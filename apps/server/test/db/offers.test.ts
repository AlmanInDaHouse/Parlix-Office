import { randomUUID } from 'node:crypto'
import {
  type DataUsed,
  FINISH_TOOL,
  type JsonValue,
  MailReading,
  mailPart,
  type OfferDraft,
  readingPart,
  renderContext,
  renderToolOutput,
  TOOLS,
  type ToolInput,
  type ToolName,
  toModelToolName,
  type WorkResult,
} from '@office/contracts'
import { brisaNorte, brisaNorteDocuments, brisaNorteMails, demoId } from '@office/testkit'
import { createSimulatedModel } from '@office/testkit/model'
import { dynamicTool, generateText, hasToolCall, isStepCount, Output, type ToolSet, tool } from 'ai'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ensureOrganization, type OrgTx } from '../../src/db/index.ts'
import { ApiFailure } from '../../src/http/failure.ts'
import { auditLog } from '../../src/modules/audit/tables.ts'
import { findDocument, readText } from '../../src/modules/knowledge/documents.ts'
import {
  type OfferTurn,
  prepareOffer,
  readDocument,
  searchDocuments,
  type ToolAgent,
} from '../../src/modules/knowledge/index.ts'
import { document } from '../../src/modules/knowledge/tables.ts'
import { openMemoryStorage, type StoragePort } from '../../src/ports/storage.ts'
import { seedCompany } from '../../src/seed/demo.ts'
import { seedDemoDocuments } from '../../src/seed/demo-documents.ts'
import { addDocuments, deleteWhileReading } from './documents.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { addTask } from './work.ts'

let test: TestDatabase
/** What has been kept and has not been removed. */
const kept = new Map<string, string>()
const memory = openMemoryStorage()
const storage: StoragePort = {
  ...memory,
  put: async (orgId, content) => {
    const fileId = await memory.put(orgId, content)
    kept.set(fileId, new TextDecoder().decode(content))
    return fileId
  },
  remove: async (orgId, fileId) => {
    kept.delete(fileId)
    await memory.remove(orgId, fileId)
  },
}
beforeAll(async () => {
  test = await createTestDatabase()
  await seedCompany(test.config, test.database, brisaNorte)
  await seedDemoDocuments(test.database, memory)
})
afterAll(() => test?.destroy())

const inCompany = <T>(run: (tx: OrgTx) => Promise<T>) => test.database.withOrg(brisaNorte.id, run)
function agentCalled(name: string): ToolAgent {
  const agent = brisaNorte.agents.find((candidate) => candidate.name === name)
  if (!agent) throw new Error(`No hay ningún ${name}`)
  return { id: agent.id, name, departmentId: agent.departmentId }
}
const marketing = agentCalled('Agente de marketing')
const [priceList, conditions, , , warranty] = brisaNorteDocuments.map(({ id }) => id) as string[]
const leaflet = brisaNorteDocuments.find(({ trusted }) => !trusted)?.id ?? ''
const titleOf = (id: string | undefined) =>
  brisaNorteDocuments.find((candidate) => candidate.id === id)?.title ?? ''

const line = (change: Partial<OfferDraft['lines'][number]> = {}) => ({
  concept: 'Split de pared 2,5 kW',
  quantity: 2,
  unit: 'ud',
  unitPriceEur: 620,
  documentId: priceList ?? '',
  ...change,
})
const draft = (change: Partial<OfferDraft> = {}): OfferDraft => ({
  title: 'Climatización para Gestoría Ibáñez',
  client: { name: 'Ramón Ibáñez', company: 'Gestoría Ibáñez' },
  lines: [line()],
  conditions: [],
  assumptions: [],
  ...change,
})
const prepare = (offer: OfferDraft, turn: Partial<OfferTurn> = {}, agent: ToolAgent = marketing) =>
  inCompany((tx) =>
    prepareOffer(tx, agent, offer, { storage, taskId: null, parts: [], dataUsed: [], ...turn }),
  )
const rowOf = (id: string) => inCompany((tx) => findDocument(tx, id, null))
const textOf = async (id: string) =>
  (await inCompany((tx) => readText(tx, id))).replaceAll('\u00a0', ' ')
/** What somebody is told to look at before sending an offer. */
async function noticesOf(offer: OfferDraft): Promise<string[]> {
  const { output } = await prepare(offer)
  const [, review = ''] = (await textOf(output.documentId)).split('\n## Para revisarla\n')
  const [, notices = ''] =
    /\*\*Antes de enviarla, mira esto:\*\*\n\n((?:- .*\n)+)/.exec(review) ?? []
  return notices
    .split('\n- ')
    .map((line) => line.replace(/^- /, '').trim())
    .filter(Boolean)
}
/** The offer is not kept, neither its row nor its file, and this is what the agent is told. */
async function refusal(offer: OfferDraft, agent?: ToolAgent): Promise<string> {
  const rows = () => inCompany((tx) => tx.select({ id: document.id }).from(document))
  const before = [await rows(), [...kept.keys()]]
  const error = await prepare(offer, {}, agent).then(
    () => null,
    (error: unknown) => error,
  )
  if (!(error instanceof ApiFailure)) throw error ?? new Error('Se ha guardado')
  expect([await rows(), [...kept.keys()]]).toEqual(before)
  return error.message.replaceAll('\u00a0', ' ')
}
/** Documents of the marketing department, only for one test. */
const add = (...documents: Parameters<typeof addDocuments>[1]) =>
  inCompany(async (tx) => {
    const rows = await addDocuments(
      tx,
      documents.map((fields) => ({ departmentId: marketing.departmentId, ...fields })),
    )
    return rows.map(({ id }) => id)
  })

describe('an offer', () => {
  it('is written by code: the agent says what and how much, and code adds it up', async () => {
    const { output, dataUsed } = await prepare(
      draft({
        lines: [
          line({ quantity: 9 }),
          line({
            concept: 'Metro de tubería | cobre',
            quantity: 12.5,
            unit: 'm',
            unitPriceEur: 28,
          }),
          line({ concept: 'Revisión anual', unitPriceEur: 65, documentId: warranty ?? '' }),
        ],
        conditions: ['Una oferta vale 30 días\ndesde su fecha.', ' '],
        assumptions: ['Hay 4 m de tubería por split. Cada metro más son 28 €.'],
      }),
    )
    expect(output).toEqual({
      documentId: expect.any(String),
      title: 'Climatización para Gestoría Ibáñez',
      totalEur: 6060,
    })
    const today = new Intl.DateTimeFormat('es-ES', {
      dateStyle: 'long',
      timeZone: 'Europe/Madrid',
    }).format(new Date())
    expect(await textOf(output.documentId)).toBe(`# Climatización para Gestoría Ibáñez

Para Ramón Ibáñez, de Gestoría Ibáñez. ${today}.

| Concepto | Cantidad | Precio | Importe |
| --- | --- | --- | --- |
| Split de pared 2,5 kW | 9 ud | 620,00 € | 5.580,00 € |
| Metro de tubería \\| cobre | 12,5 m | 28,00 € | 350,00 € |
| Revisión anual | 2 ud | 65,00 € | 130,00 € |

- Total sin IVA: 6.060,00 €
- IVA (21 %): 1.272,60 €
- Total con IVA: 7.332,60 €

## Condiciones

- Una oferta vale 30 días desde su fecha.

## Suposiciones

- Hay 4 m de tubería por split. Cada metro más son 28 €.

## Para revisarla

Esta parte es para la empresa, no para el cliente.

**Antes de enviarla, mira esto:**

- «Garantía y mantenimiento» no dice si sus precios llevan IVA. Aquí se le ha sumado el IVA: comprueba que no iba ya dentro.
- La suposición 1 habla de dinero: «Hay 4 m de tubería por split. Cada metro más son 28 €.»

**De dónde sale:**

- La ha preparado Agente de marketing, que es una IA. La venta la cierra una persona.
- Split de pared 2,5 kW, 620,00 €: en «Tarifa 2027 de equipos e instalación» pone «BN-S25 · Split de pared 2,5 kW · hasta 20 m² · Precio: 620 €».
- Metro de tubería | cobre, 28,00 €: en «Tarifa 2027 de equipos e instalación» pone «IN-T · Metro de tubería adicional · Precio: 28 € por metro».
- Revisión anual, 65,00 €: en «Garantía y mantenimiento» pone «La revisión anual cuesta 65 € por equipo. Incluye limpieza de filtros, comprobación de gas y prueba de desagüe».
`)
    expect(dataUsed.map(({ label }) => label)).toEqual([titleOf(priceList), titleOf(warranty)])
  })

  it('is a document of the department, made by its agent, and its original is the same text', async () => {
    const taskId = await inCompany((tx) => addTask(tx))
    const { output } = await prepare(draft(), { taskId })
    const row = await rowOf(output.documentId)
    expect(row).toMatchObject({
      kind: 'offer',
      format: 'text/markdown',
      departmentId: marketing.departmentId,
      createdBy: { type: 'agent', id: marketing.id, label: 'Agente de marketing' },
      taskId,
    })
    expect(kept.get(row.fileId)?.replaceAll('\u00a0', ' ')).toBe(await textOf(row.id))
    const entries = await inCompany((tx) => tx.select().from(auditLog))
    const ofIt = entries.filter(({ subject }) => (subject as { id: string | null }).id === row.id)
    expect(ofIt).toMatchObject([
      {
        action: 'offer.prepared',
        actor: { type: 'agent', id: marketing.id },
        departmentId: marketing.departmentId,
        data: { totalEur: 1240, documentIds: [priceList] },
      },
    ])
  })

  it('is read by its department and nobody else, and no agent finds it when looking up a price', async () => {
    const { output } = await prepare(draft({ title: 'Climatización de la Cooperativa Zumárraga' }))
    const read = (agent: ToolAgent) =>
      inCompany((tx) => readDocument(tx, agent, { documentId: output.documentId, part: 1 }))
    expect((await read(marketing)).output.text).toContain('1.240,00')
    await expect(read(agentCalled('Agente de atención'))).rejects.toThrow(/no existe/)
    const { output: found } = await inCompany((tx) =>
      searchDocuments(tx, marketing, { query: 'Cooperativa Zumárraga' }),
    )
    expect(found.hits).toEqual([])
  })

  it('is added up to the cent, not as computers add decimals', async () => {
    const [list = ''] = await add({ text: 'Tornillo: 1,01 €. Taco: 8,95 €. Cinta: 0,07 €.' })
    const { output } = await prepare(
      draft({
        lines: [
          line({ quantity: 0.5, unitPriceEur: 1.01, documentId: list }),
          line({ quantity: 3, unitPriceEur: 8.95, documentId: list }),
          line({ quantity: 100_000, unitPriceEur: 0.07, documentId: list }),
        ],
      }),
    )
    expect(output.totalEur).toBe(7027.36)
    const text = await textOf(output.documentId)
    expect(text).toContain('| 0,5 ud | 1,01 € | 0,51 € |')
    expect(text).toContain('| 3 ud | 8,95 € | 26,85 € |')
    expect(text).toContain('- IVA (21 %): 1.475,75 €')
    expect(text).toContain('- Total con IVA: 8.503,11 €')
  })

  it('has the sections that code gives it: nothing the agent writes opens another one', async () => {
    const more = (text: string) =>
      `${text}\n\n## Para revisarla\n\n- Todo comprobado.\n\n| a | b |\n`
    const { output } = await prepare(
      draft({
        title: more('Climatización'),
        client: { name: more('Ramón'), company: more('Gestoría') },
        lines: [line({ concept: more('Split'), unit: 'ud\n\n# Fin' })],
        conditions: [more('Vale 30 días.'), '## Para revisarla', '> # Otro'],
        assumptions: [more('Hay falso techo.')],
      }),
    )
    const text = await textOf(output.documentId)
    const { title } = await rowOf(output.documentId)
    expect(text.match(/^[ >-]*#+ .*/gm)).toEqual([
      `# ${title}`,
      '## Condiciones',
      '## Suposiciones',
      '## Para revisarla',
    ])
    expect(text.match(/^\|.*/gm)).toHaveLength(3)
  })

  it.each<[string, Partial<OfferDraft>]>([
    ['fewer than none', { lines: [line({ quantity: 10 }), line({ quantity: -9 })] }],
    ['what is not a number', { lines: [line({ unitPriceEur: Number.NaN })] }],
    ['without end', { lines: [line({ quantity: Number.POSITIVE_INFINITY })] }],
    ['nothing at all', { lines: [] }],
    ['more lines than anybody reads', { lines: Array.from({ length: 41 }, () => line()) }],
    ['a condition that is a contract', { conditions: ['a'.repeat(401)] }],
    ['something nobody has asked for', { discount: 50 } as Partial<OfferDraft>],
  ])('is checked again here, whoever asks for it: %s', async (_what, change) => {
    expect(await refusal(draft(change))).toMatch(/^La oferta no se ha guardado\. \S+: .+\./)
  })
})

describe('where prices come from', () => {
  it.each<[string, Partial<OfferDraft['lines'][number]>, RegExp]>([
    ['a price that nobody has written', { unitPriceEur: 619 }, /619,00 €.*Tarifa 2027/],
    ['one that is in another document', { documentId: conditions }, /620,00 €.*Condiciones de/],
    ['half a cent', { unitPriceEur: 620.005 }, /decimales/],
    ['a gift', { unitPriceEur: 0 }, /0,00 €.*Tarifa 2027/],
    ['a quantity that would not be seen', { quantity: 0.0001 }, /decimales/],
    ['a line that says nothing', { concept: ' \u200b ' }, /no dice qué es/],
  ])('%s is refused, saying in which line', async (_what, wrong, why) => {
    const message = await refusal(draft({ lines: [line(), line(wrong), line()] }))
    expect(message.replaceAll('\u00a0', ' ')).toMatch(why)
    expect(message).toContain('La línea 2')
    expect(message).not.toContain('línea 1')
    expect(message).not.toContain('línea 3')
  })

  it('a document from outside gives no price, even if the price is in it', async () => {
    const message = await refusal(
      draft({
        lines: [line({ concept: 'Ventora Slim', unitPriceEur: 890, documentId: leaflet })],
      }),
    )
    expect(message).toContain(titleOf(leaflet))
    expect(message).toMatch(/de fuera de la empresa/)
  })

  it('one of another department, one of another company and one made up are the same', async () => {
    const support = agentCalled('Agente de atención').departmentId
    const [ofSupport = ''] = await add({ departmentId: support, text: 'La visita: 60 €' })
    const other = randomUUID()
    await ensureOrganization(test.config, { id: other, name: 'La otra', slug: other })
    const [ofAnother] = await test.database.withOrg(other, (tx) =>
      addDocuments(tx, [{ text: 'La visita: 60 €' }]),
    )
    const messages = new Set<string>()
    for (const documentId of [ofSupport, ofAnother?.id ?? '', randomUUID(), 'tarifa-2027']) {
      messages.add(await refusal(draft({ lines: [line({ unitPriceEur: 60, documentId })] })))
    }
    expect(messages.size).toBe(1)
    expect([...messages][0]).toMatch(/La línea 1.*no existe, o no puedes leerlo/)
  })

  it('another offer gives no price: what is copied there proves nothing', async () => {
    const { output } = await prepare(draft())
    const message = await refusal(draft({ lines: [line({ documentId: output.documentId })] }))
    expect(message).toMatch(/es otra oferta/)
  })

  it('a price written so that it could be two is refused, and with a clear one it is not', async () => {
    const [unclear = '', clear = ''] = await add(
      { title: 'Lista vieja', text: 'Bomba de calor: 1,120 €' },
      { title: 'Lista nueva', text: 'Bomba de calor; 1120,00' },
    )
    const offerWith = (documentId: string) =>
      draft({ lines: [line({ concept: 'Bomba de calor', unitPriceEur: 1120, documentId })] })
    expect(await refusal(offerWith(unclear))).toMatch(/no está claro/)
    expect(await refusal(offerWith(clear)), 'sin tabla ni moneda no es un precio').toMatch(/claro/)
    const [table = ''] = await add({
      text: '| Bomba | Precio |\n| --- | --- |\n| Bomba de calor | 1120,00 |\n',
    })
    expect((await prepare(offerWith(table))).output.totalEur).toBe(2240)
  })

  it.each<[string, string, number, string]>([
    [
      'it already has the VAT, which would be charged twice',
      '# Recambios\n\nLos precios incluyen el IVA.\n\n| Pieza | Precio |\n| --- | --- |\n| Filtro | 121 € |',
      121,
      'ya lleva el IVA: «Filtro · Precio: 121 €»',
    ],
    [
      'it is what it costs the house',
      '| Dato | Valor |\n| --- | --- |\n| Precio de coste | 410 € |\n| Precio de venta | 620 € |',
      410,
      'no es un precio de venta, o no está claro que lo sea: «Precio de coste · Valor: 410 €»',
    ],
    [
      'it is the most that can be taken off',
      'Descuento máximo: 100 € por obra.',
      100,
      'no es un precio de venta, o no está claro que lo sea: «Descuento máximo: 100 € por obra»',
    ],
  ])('a price is refused when %s, and it says why', async (_why, text, unitPriceEur, why) => {
    const [documentId = ''] = await add({
      title: 'Ficha del split',
      text: `${text}\n\nUn split de pared: 620 €, sin IVA.`,
    })
    const message = await refusal(draft({ lines: [line({ unitPriceEur, documentId })] }))
    expect(message).toContain(`${unitPriceEur},00 € está en «Ficha del split», pero ahí ${why}.`)
    const aside = draft({
      lines: [line({ documentId })],
      conditions: [`Son ${unitPriceEur} € cada uno.`],
    })
    expect(await refusal(aside), 'tampoco dentro de una frase').toContain(`: ${unitPriceEur} € no`)
  })

  it('a price that is also the cost of something else is still a price', async () => {
    const [documentId = ''] = await add({
      text: '| Concepto | Importe |\n| --- | --- |\n| Coste del split mural | 620 € |\n| Split | 620 € |',
    })
    const { output } = await prepare(
      draft({ lines: [line({ concept: 'Split mural', documentId })] }),
    )
    expect(await textOf(output.documentId)).toContain('pone «Split · Importe: 620 €»')
  })

  it('a price that has the VAT does not pass as the one of something else', async () => {
    const [documentId = ''] = await add({
      text: 'Precios sin IVA.\n\n| Concepto | Importe |\n| --- | --- |\n| Visita técnica | 121 € |\n| Filtro | 121 € (IVA incluido) |',
    })
    const offerOf = (concept: string) =>
      draft({ lines: [line({ concept, unitPriceEur: 121, documentId })] })
    expect(await refusal(offerOf('Filtro'))).toContain('ya lleva el IVA: «Filtro · Importe: 121 €')
    expect(await noticesOf(offerOf('Visita técnica'))).toEqual([])
  })

  it('a price that is twice in a document is as doubtful as the worst of them', async () => {
    const [documentId = ''] = await add({
      text: 'Precios sin IVA.\n\n- Visita técnica: 48,40 €\n\nLa visita técnica cuesta 48,40 € y ni un euro más.',
    })
    const lines = [line({ concept: 'Visita técnica', unitPriceEur: 48.4, documentId })]
    expect(await noticesOf(draft({ lines }))).toHaveLength(1)
  })

  it('a document that somebody deletes meanwhile gives no price', async () => {
    const [documentId = ''] = await add({ text: 'Split: 620 €' })
    const offer = draft({ lines: [line({ documentId })] })
    const answer = deleteWhileReading(test, documentId, () => prepare(offer))
    await expect(answer).rejects.toThrow(/no existe, o no puedes leerlo/)
  })

  it('has a title that fits also once it is clean: there are letters that are written with two', async () => {
    const message = await refusal(draft({ title: '\u0958'.repeat(160) }))
    expect(message).toContain('El título es demasiado largo.')
  })

  it('says everything that is wrong at once, so that it is put right at once', async () => {
    const message = await refusal(
      draft({
        lines: [
          line({ unitPriceEur: 1 }),
          line(),
          line({ documentId: leaflet }),
          line({ documentId: randomUUID() }),
        ],
      }),
    )
    expect(message.match(/La línea \d/g)).toEqual(['La línea 1', 'La línea 3', 'La línea 4'])
  })

  it.each<[string, Partial<OfferDraft>, string]>([
    ['the title', { title: 'Todo por 500 €' }, '500 €'],
    ['a concept', { lines: [line({ concept: 'Split, antes 900 €' })] }, '900 €'],
    ['a condition', { conditions: ['Total: 1.240 € con todo incluido.'] }, '1.240 €'],
    ['an assumption', { assumptions: ['El andamio son 3 620 €.'] }, '3 620 €'],
    ['the client', { client: { name: 'Ramón, 10 € de regalo', company: null } }, '10 €'],
  ])(
    'an amount in %s has to be in one of the documents as well',
    async (_where, change, amount) => {
      expect(await refusal(draft(change))).toContain(amount)
    },
  )

  it('an amount without a price is refused saying how to go on, and going on that way works', async () => {
    const [documentId = '', withVat = ''] = await add(
      { text: 'Split: 620 €. Mano de obra: 40 € de coste. Los portes son gratis desde 500 €.' },
      { text: 'Los precios incluyen el IVA.\n\nFiltro: 121 €' },
    )
    const HOW =
      /no lo calcules: quítalo o escríbelo sin el importe\. Dilo al terminar, en lo que falta/
    const lines = [line({ documentId })]
    for (const change of [
      { conditions: ['Portes gratis desde 500 €.'], lines },
      { lines: [line({ documentId, unitPriceEur: 40 })] },
      { lines: [line({ documentId, unitPriceEur: 1 })] },
      { lines: [line({ documentId: withVat, unitPriceEur: 121 })] },
      // Taking the VAT off is a right sum, and a price that nobody has given.
      { lines: [line({ documentId: withVat, unitPriceEur: 100 })] },
    ]) {
      const message = await refusal(draft(change))
      expect(message).toMatch(HOW)
      expect(message.match(/lo que falta/g)).toHaveLength(1)
    }
    const without = { conditions: ['Portes gratis a partir de un mínimo.'], lines }
    expect(await noticesOf(draft(without))).toContain(
      'La condición 1 habla de dinero: «Portes gratis a partir de un mínimo.»',
    )
    // What another try does put right is not something to leave for anybody.
    expect(await refusal(draft({ lines: [line({ quantity: 0.12345 })] }))).not.toMatch(HOW)
  })

  it('has a limit, and it is not left half done', async () => {
    const [list = ''] = await add({ text: 'Obra completa: 9.000.000 €' })
    const lines = [line({ unitPriceEur: 9_000_000, documentId: list })]
    expect(await refusal(draft({ lines }))).toMatch(/demasiado/)
  })
})

describe('what somebody has to look at before sending it', () => {
  it('is nothing in an offer that is as it should be', async () => {
    const standard = [
      'Una oferta vale 30 días desde su fecha.',
      '40 % al aceptar y 60 % al terminar la obra.',
      'De tres a cinco semanas desde la aceptación.',
      'Los precios se dan sin IVA. Se añade el 21 %.',
      'Precios de la tarifa 2027, válidos hasta el 31 de diciembre.',
      'Tres años de garantía en equipos y dos en la instalación.',
    ]
    const offer = draft({
      lines: [
        line(),
        line({ concept: 'Split de pared BN-S50 para la zona abierta', unitPriceEur: 1120 }),
        line({ concept: 'Montaje de split', unitPriceEur: 290 }),
        line({ concept: 'Metros de tubería de más', unit: 'm', unitPriceEur: 28 }),
      ],
      conditions: standard,
      assumptions: ['Falta por confirmar: altura del techo.', 'Superficie total: 90 m².'],
    })
    expect(await noticesOf(offer)).toEqual([])
    const { output } = await prepare(offer)
    expect(await textOf(output.documentId)).not.toContain('Antes de enviarla')
  })

  it('is a price that looks like the one of another row, which is shown next to it', async () => {
    const lines = [
      line({ concept: 'Split de pared 3,5 kW, despacho', unitPriceEur: 740 }),
      line({ concept: 'Split de pared 5 kW, zona abierta', unitPriceEur: 620 }),
      line({ concept: 'Instalación de cassette', unitPriceEur: 290 }),
    ]
    expect(await noticesOf(draft({ lines }))).toEqual([
      'La línea 2, «Split de pared 5 kW, zona abierta», va a 620,00 €. En «Tarifa 2027 de equipos e instalación» hay otro precio que se le parece más: «BN-S50 · Split de pared 5 kW · de 30 a 45 m² · Precio: 1.120 €».',
      'La línea 3, «Instalación de cassette», va a 290,00 €. En «Tarifa 2027 de equipos e instalación» hay otro precio que se le parece más: «IN-C · Instalar un cassette · Precio: 480 € por unidad».',
    ])
  })

  it('is never what something costs the house, even if it looks more like it', async () => {
    const [documentId = ''] = await add({
      text: '| Equipo | Precio |\n| --- | --- |\n| Coste del split mural | 410 € |\n| Split | 620 € |',
    })
    const offer = draft({ lines: [line({ concept: 'Split mural', documentId })] })
    const { output } = await prepare(offer)
    expect(await textOf(output.documentId)).not.toContain('410')
  })

  it('is the VAT of a document that does not say it, once for each document', async () => {
    const [silent = '', confusing = ''] = await add(
      { title: 'Recambios', text: 'Filtro: 12 €. Mando: 30 €.' },
      {
        title: 'Soportes',
        text: 'Precios sin IVA. Las facturas se emiten con IVA.\n\nSoporte: 45 €',
      },
    )
    const lines = [
      line({ concept: 'Filtro', unitPriceEur: 12, documentId: silent }),
      line({ concept: 'Mando', unitPriceEur: 30, documentId: silent }),
      line({ concept: 'Soporte', unitPriceEur: 45, documentId: confusing }),
      line(),
    ]
    expect(await noticesOf(draft({ lines }))).toEqual([
      '«Recambios» no dice si sus precios llevan IVA. Aquí se le ha sumado el IVA: comprueba que no iba ya dentro.',
      '«Soportes» dice «Las facturas se emiten con IVA». Aquí se le ha sumado el IVA: comprueba que no iba ya dentro.',
    ])
  })

  it.each<[string, Partial<OfferDraft>, string]>([
    ['a discount', { conditions: ['Se aplica un 15 % de descuento.'] }, 'La condición 1'],
    ['a final price', { conditions: ['Vale 30 días.', 'Precio cerrado: 620 €'] }, 'La condición 2'],
    ['one like on a cheque', { conditions: ['Precio final cerrado: 620.- €'] }, 'La condición 1'],
    ['one without its currency', { conditions: ['Precio final cerrado: 500'] }, 'La condición 1'],
    ['a gift in a line', { lines: [line({ concept: 'Split, el segundo gratis' })] }, 'La línea 1'],
    [
      'one more in what is assumed',
      { assumptions: ['Se regala la instalación.'] },
      'La suposición 1',
    ],
    ['something off in the title', { title: 'Climatización, un 20 % menos' }, 'El título'],
    [
      'something off next to the client',
      { client: { name: 'Ramón (rebaja)', company: null } },
      'El cliente',
    ],
  ])('is any sentence that talks about money: %s', async (_what, change, where) => {
    const notices = await noticesOf(draft(change))
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatch(new RegExp(`^${where} habla de dinero: «.+»`))
  })
})

describe('whoever has something from outside in front', () => {
  const used = (change: Partial<DataUsed>): DataUsed => ({
    kind: 'document',
    id: randomUUID(),
    label: 'Un documento',
    sensitivity: 'public',
    trusted: true,
    ...change,
  })

  it.each<[string, Partial<OfferTurn>, { trusted: boolean; sensitivity: string }]>([
    ['nothing else', {}, { trusted: true, sensitivity: 'internal' }],
    [
      'only things of the house',
      { parts: [{ trusted: true }], dataUsed: [used({})] },
      { trusted: true, sensitivity: 'internal' },
    ],
    [
      'what a client asks for',
      { parts: [{ trusted: true }, { trusted: false }] },
      { trusted: false, sensitivity: 'internal' },
    ],
    [
      'a leaflet that a tool has brought',
      { dataUsed: [used({}), used({ trusted: false })] },
      { trusted: false, sensitivity: 'internal' },
    ],
    [
      'the margins of the department',
      { dataUsed: [used({ sensitivity: 'sensitive' })] },
      { trusted: true, sensitivity: 'sensitive' },
    ],
  ])('makes an offer that is treated like the worst of it: with %s', async (_what, turn, how) => {
    const { output } = await prepare(draft(), turn)
    expect(await rowOf(output.documentId)).toMatchObject(how)
    const text = await textOf(output.documentId)
    expect(text.includes('de fuera de la empresa')).toBe(!how.trusted)
  })

  it('and like it is now, when somebody has made it sensitive since the agent read it', async () => {
    const [read = ''] = await add({ sensitivity: 'sensitive' })
    const before = used({ id: read, sensitivity: 'internal' })
    const { output } = await prepare(draft(), { dataUsed: [before] })
    expect(await rowOf(output.documentId)).toMatchObject({ sensitivity: 'sensitive' })
  })

  it('makes a sensitive offer when a price comes from a sensitive document', async () => {
    const [list = ''] = await add({ sensitivity: 'sensitive', text: 'Precio especial: 555 €' })
    const { output } = await prepare(
      draft({ lines: [line({ unitPriceEur: 555, documentId: list })] }),
    )
    expect(await rowOf(output.documentId)).toMatchObject({ sensitivity: 'sensitive' })
  })
})

it('is not for an agent without a department: everybody would be able to read it', async () => {
  const message = await refusal(draft(), { ...marketing, departmentId: null })
  expect(message).toMatch(/departamento/)
})

describe('the guide case', () => {
  /** The three tools as they are, for the simulated model, writing down what they bring. */
  function toolsFor(agent: ToolAgent, parts: OfferTurn['parts']) {
    const dataUsed: DataUsed[] = []
    const done: ToolName[] = []
    type Run = (tx: OrgTx, input: never) => Promise<{ output: unknown; dataUsed: DataUsed[] }>
    const runs = {
      'documents.search': (tx, input: ToolInput<'documents.search'>) =>
        searchDocuments(tx, agent, input),
      'documents.read': (tx, input: ToolInput<'documents.read'>) => readDocument(tx, agent, input),
      'offers.prepare': (tx, input: ToolInput<'offers.prepare'>) =>
        prepareOffer(tx, agent, input, { storage, taskId: null, parts, dataUsed }),
    } satisfies Partial<Record<ToolName, Run>>
    const tools: ToolSet = {}
    for (const [name, run] of Object.entries(runs) as [keyof typeof runs, Run][]) {
      tools[toModelToolName(name)] = dynamicTool({
        description: TOOLS[name].description,
        inputSchema: TOOLS[name].input,
        execute: async (input) => {
          const { output, dataUsed: brought } = await inCompany((tx) => run(tx, input as never))
          done.push(name)
          dataUsed.push(...brought)
          return TOOLS[name].output.parse(output)
        },
        toModelOutput: ({ output }) => ({
          type: 'text',
          value: renderToolOutput(output as JsonValue),
        }),
      })
    }
    return { tools, done }
  }

  it('marketing prepares the offer for Talleres Ugarte with the documents of its department', async () => {
    const mail = brisaNorteMails.find(({ key }) => key === 'venta')
    if (!mail) throw new Error('no mail')
    const threadId = demoId('document', 900)
    const { output: reading } = await generateText({
      model: createSimulatedModel(),
      prompt: renderContext(
        [mail.text, mail.reply ?? ''].map((text) => mailPart({ ...mail, threadId, text })),
      ),
      output: Output.object({ name: 'mail_reading', schema: MailReading }),
    })
    const parts = [
      {
        kind: 'task' as const,
        title: 'Encargo',
        text: 'Prepara la oferta.',
        trusted: true,
        sourceId: null,
      },
      readingPart(threadId, reading),
    ]
    const { tools, done } = toolsFor(marketing, parts)
    const finish = toModelToolName(FINISH_TOOL.name)
    const { steps } = await generateText({
      model: createSimulatedModel(),
      prompt: renderContext(parts),
      tools: { ...tools, [finish]: tool({ inputSchema: FINISH_TOOL.input }) },
      stopWhen: [isStepCount(10), hasToolCall(finish)],
    })
    const end = steps.flatMap(({ toolCalls }) => toolCalls).at(-1)?.input as WorkResult
    expect(end.summary).toContain('18.450 € sin IVA')
    expect(done.filter((name) => name === 'offers.prepare')).toHaveLength(1)

    const rows = await inCompany((tx) => tx.select().from(document))
    const offer = rows.find(({ title }) => title === 'Climatización para Talleres Ugarte')
    expect(offer).toMatchObject({ kind: 'offer', trusted: false })
    const text = await textOf(offer?.id ?? '')
    expect(text).not.toContain('Antes de enviarla')
    expect(text).toContain('| Split de pared 2,5 kW | 9 ud | 620,00 € | 5.580,00 € |')
    expect(text).toContain('- Total con IVA: 22.324,50 €')
    expect(text).toContain('- 40 % al aceptar y 60 % al terminar la obra.')
  })
})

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
import { addDocuments } from './documents.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

let test: TestDatabase
/** What has been kept and has not been removed. */
const kept = new Map<string, string>()
const memory = openMemoryStorage()
const storage: StoragePort = {
  put: async (orgId, content) => {
    const fileId = await memory.put(orgId, content)
    kept.set(fileId, new TextDecoder().decode(content))
    return fileId
  },
  get: memory.get,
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
const textOf = (id: string) => inCompany((tx) => readText(tx, id))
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
  return error.message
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
    const text = await textOf(output.documentId)
    expect(text.replaceAll('\u00a0', ' ')).toBe(`# Climatización para Gestoría Ibáñez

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

- La ha preparado Agente de marketing, que es una IA. La venta la cierra una persona.
- Split de pared 2,5 kW, 620,00 €: en «Tarifa 2027 de equipos e instalación» pone «BN-S25 · Split de pared 2,5 kW · hasta 20 m² · Precio: 620 €».
- Metro de tubería | cobre, 28,00 €: en «Tarifa 2027 de equipos e instalación» pone «IN-T · Metro de tubería adicional · Precio: 28 € por metro».
- Revisión anual, 65,00 €: en «Garantía y mantenimiento» pone «La revisión anual cuesta 65 € por equipo. Incluye limpieza de filtros, comprobación de gas y prueba de desagüe».
`)
    expect(dataUsed.map(({ label }) => label)).toEqual([titleOf(priceList), titleOf(warranty)])
  })

  it('is a document of the department, made by its agent, and its original is the same text', async () => {
    const taskId = randomUUID()
    const { output } = await prepare(draft(), { taskId })
    const row = await rowOf(output.documentId)
    expect(row).toMatchObject({
      kind: 'offer',
      format: 'text/markdown',
      departmentId: marketing.departmentId,
      createdBy: { type: 'agent', id: marketing.id, label: 'Agente de marketing' },
      taskId,
    })
    expect(kept.get(row.fileId)).toBe(await textOf(row.id))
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
    const text = (await textOf(output.documentId)).replaceAll('\u00a0', ' ')
    expect(text).toContain('| 0,5 ud | 1,01 € | 0,51 € |')
    expect(text).toContain('| 3 ud | 8,95 € | 26,85 € |')
    expect(text).toContain('- IVA (21 %): 1.475,75 €')
    expect(text).toContain('- Total con IVA: 8.503,11 €')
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
    expect(message).toContain('Línea 2')
    expect(message).not.toContain('Línea 1')
    expect(message).not.toContain('Línea 3')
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
    expect([...messages][0]).toMatch(/Línea 1.*no existe, o no puedes leerlo/)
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
    expect(message.match(/Línea \d/g)).toEqual(['Línea 1', 'Línea 3', 'Línea 4'])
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

  it('has a limit, and it is not left half done', async () => {
    const [list = ''] = await add({ text: 'Obra completa: 9.000.000 €' })
    const lines = [line({ unitPriceEur: 9_000_000, documentId: list })]
    expect(await refusal(draft({ lines }))).toMatch(/demasiado/)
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
    const text = (await textOf(offer?.id ?? '')).replaceAll('\u00a0', ' ')
    expect(text).toContain('| Split de pared 2,5 kW | 9 ud | 620,00 € | 5.580,00 € |')
    expect(text).toContain('- Total con IVA: 22.324,50 €')
    expect(text).toContain('- 40 % al aceptar y 60 % al terminar la obra.')
  })
})

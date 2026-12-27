import { randomUUID } from 'node:crypto'
import { DOCUMENT_PART_MAX } from '@office/contracts'
import { brisaNorte, brisaNorteDocuments } from '@office/testkit'
import { eq, inArray } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type DocumentQuestion, documentQuestions } from '../../../../evals/documentos/preguntas.ts'
import { ensureOrganization, type OrgTx } from '../../src/db/index.ts'
import { listDocuments } from '../../src/modules/knowledge/documents.ts'
import { readDocument, searchDocuments } from '../../src/modules/knowledge/index.ts'
import { document } from '../../src/modules/knowledge/tables.ts'
import { openMemoryStorage } from '../../src/ports/storage.ts'
import { seedCompany } from '../../src/seed/demo.ts'
import { seedDemoDocuments } from '../../src/seed/demo-documents.ts'
import { addDocuments } from './documents.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

const storage = openMemoryStorage()
let test: TestDatabase
beforeAll(async () => {
  test = await createTestDatabase()
  await seedCompany(test.config, test.database, brisaNorte)
  await seedDemoDocuments(test.database, storage)
})
afterAll(() => test?.destroy())

/** The agent of a department, as the turn that calls the tool gives it. */
function agentOf(department: string) {
  const departmentId = brisaNorte.departments.find(({ name }) => name === department)?.id
  const agent = brisaNorte.agents.find((agent) => agent.departmentId === departmentId)
  if (!agent || !departmentId) throw new Error(`No hay ningún agente en ${department}`)
  return { id: agent.id, name: agent.name, departmentId }
}
const search = async (department: string, query: string) => {
  const run = await test.database.withOrg(brisaNorte.id, (tx) =>
    searchDocuments(tx, agentOf(department), { query }),
  )
  return run.output.hits
}
const titlesFor = async (department: string, query: string) =>
  (await search(department, query)).map(({ title }) => title)

/** A company with only these documents. The search is made by an agent that has no department. */
async function searchIn(documents: Parameters<typeof addDocuments>[1], query: string) {
  const orgId = randomUUID()
  await ensureOrganization(test.config, { id: orgId, name: 'Palabras', slug: orgId })
  return test.database.withOrg(orgId, async (tx) => {
    await addDocuments(tx, documents)
    const agent = { id: randomUUID(), name: 'Agente', departmentId: null }
    return (await searchDocuments(tx, agent, { query })).output.hits
  })
}

describe('the twenty questions about the documents of Brisa Norte', () => {
  /** The place of the answer in the list, counting from 1. Null when it is not there. */
  const placeOf = (
    { documents, answer }: DocumentQuestion,
    hits: Awaited<ReturnType<typeof search>>,
  ) => {
    const at = hits.findIndex(
      ({ title, excerpt }) =>
        documents.includes(title) && excerpt.toLowerCase().includes(answer.toLowerCase()),
    )
    return at < 0 ? null : at + 1
  }

  it('have their answer among the first three for the agent that gets them, in 18 or more', async () => {
    const places = await Promise.all(
      documentQuestions.map(async (question) => ({
        question: question.question,
        place: placeOf(question, await search(question.asks, question.question)),
      })),
    )
    const missed = places.filter(({ place }) => place === null || place > 3)
    console.info(
      `Preguntas con la respuesta entre los tres primeros: ${places.length - missed.length} de ${places.length}.`,
      `En primer lugar: ${places.filter(({ place }) => place === 1).length}.`,
      missed.length > 0 ? `Fallan: ${JSON.stringify(missed)}` : '',
    )
    expect(places).toHaveLength(20)
    expect(places.length - missed.length).toBeGreaterThanOrEqual(18)
  })
})

describe('the words', () => {
  // Each text is a document of its own, and is looked for with the words of the other column.
  it.each([
    ['instalación', 'Instalaciones'],
    ['instalaciones', 'La instalación'],
    ['instalacion', 'La instalación'],
    ['instalar', 'La instalación'],
    ['instalamos', 'Se instala'],
    ['garantia', 'Las garantías'],
    ['averías', 'Una averia'],
    ['facturar', 'Las facturas'],
    ['condición', 'Condiciones'],
    ['un año', 'Tres años'],
    ['días', 'Cada día'],
    ['el mes', 'Los meses'],
    ['las unidades', 'Una unidad'],
    ['un taller', 'Los talleres'],
    ['splits', 'Un split'],
    ['INVERTER', 'Con inverter'],
    ['20 m2', 'Hasta 20 m²'],
    ['1120', 'Son 1.120 €'],
    ['1.120 €', 'Son 1120 euros'],
    ['2.5 kW', 'De 2,5 kW'],
    ['BN-S25', 'Código bn-s25'],
    ['¿Cuánto cuesta?', 'La visita cuesta'],
  ])('«%s» finds «%s»', async (query, text) => {
    const hits = await searchIn(
      [
        { title: 'Uno', text: 'Nada que ver con lo que se busca.' },
        { title: 'Otro', text: `${text}.` },
      ],
      query,
    )
    expect(hits.map(({ title }) => title)).toEqual(['Otro'])
  })

  it.each([
    'l\'aire & | ! ( ) :* <-> \\ "split',
    "'; DROP TABLE document; --",
    '¿?',
    'el de la',
    '% _ *',
  ])('can be anything somebody writes: «%s»', async (query) => {
    expect(await search('Marketing y ventas', query)).toBeInstanceOf(Array)
  })
})

describe('the order', () => {
  it('puts first the document that has it in its title', async () => {
    const hits = await searchIn(
      [
        {
          title: 'Normas',
          text: 'La garantía, la garantía y la garantía. Y otra vez la garantía.',
        },
        { title: 'Garantía', text: 'Dos años.' },
      ],
      'garantía',
    )
    expect(hits.map(({ title }) => title)).toEqual(['Garantía', 'Normas'])
  })

  it('leaves out what only has some of the words, unless nothing has them all', async () => {
    const documents = [
      { title: 'Uno', text: 'El filtro del cassette.' },
      { title: 'Dos', text: 'El filtro del split.' },
      { title: 'Tres', text: 'La bomba del pozo.' },
    ]
    const titles = async (query: string) =>
      (await searchIn(documents, query)).map(({ title }) => title).toSorted()
    expect(await titles('filtro cassette')).toEqual(['Uno'])
    expect(await titles('filtro de la caldera')).toEqual(['Dos', 'Uno'])
    expect(await titles('caldera de gasoil')).toEqual([])
  })

  it('gives more to a word that few documents have than to one that all of them have', async () => {
    const hits = await searchIn(
      [
        { title: 'Uno', text: 'Al cliente, el cliente y para el cliente. Cliente.' },
        { title: 'Dos', text: 'El cliente mira el magnetotérmico.' },
        { title: 'Tres', text: 'Cliente.' },
      ],
      'el cliente pregunta por el magnetotérmico',
    )
    expect(hits[0]?.title).toBe('Dos')
  })

  it('says nothing about what other departments have: it does not change with it', async () => {
    const add = (department: string, texts: { title: string; text: string }[]) => {
      const { departmentId } = agentOf(department)
      return test.database.withOrg(brisaNorte.id, (tx) =>
        addDocuments(
          tx,
          texts.map((fields) => ({ ...fields, departmentId })),
        ),
      )
    }
    const found = () => titlesFor('Marketing y ventas', 'andamio escalera')
    await add('Marketing y ventas', [
      { title: 'Andamio', text: 'Se alquila.' },
      { title: 'Escalera', text: 'Se alquila.' },
    ])
    const before = await found()
    expect(before.toSorted()).toEqual(['Andamio', 'Escalera'])
    // If the whole company counted, the word of the first one would be common now, and worth less.
    const secret = { title: 'Reservado', text: `${before[0]} y nada más.` }
    await add('Atención al cliente', Array(8).fill(secret))
    expect(await found()).toEqual(before)
  })

  it('is the same for whoever looks at the documents of a department and for its agent', async () => {
    const [sales] = brisaNorte.departments.filter(({ name }) => name === 'Marketing y ventas')
    for (const query of ['equipos', 'unidades de pared', 'garantía de la instalación']) {
      const cards = await test.database.withOrg(brisaNorte.id, (tx) =>
        listDocuments(tx, { reach: [sales?.id ?? ''], q: query }),
      )
      const hits = await search('Marketing y ventas', query)
      expect(hits.length, query).toBeGreaterThan(1)
      expect(cards.map(({ id, excerpt }) => [id, excerpt])).toEqual(
        hits.map(({ documentId, excerpt }) => [documentId, excerpt]),
      )
    }
  })
})

describe('what comes back', () => {
  it('is the passage that answers and the part it is in, not how the document starts', async () => {
    const filler = Array.from(
      { length: 40 },
      (_, n) => `## Capítulo ${n}\n\n${'relleno '.repeat(110)}\n`,
    )
    const text = `# Manual\n\n${filler.join('\n')}\n## Desagüe\n\nSe limpia con agua templada.\n\n## Fin\n\nNada más.\n`
    const [hit] = await searchIn([{ title: 'Manual', text }], 'limpiar el desagüe')
    expect(hit?.excerpt).toBe('## Desagüe\n\nSe limpia con agua templada.')
    expect(hit?.part).toBe(4)
  })

  it('says of each piece whether it is from outside, and writes down everything it used', async () => {
    const run = await test.database.withOrg(brisaNorte.id, (tx) =>
      searchDocuments(tx, agentOf('Marketing y ventas'), { query: 'unidades de pared' }),
    )
    const { hits } = run.output
    const leaflet = hits.find(({ title }) => title.startsWith('Folleto'))
    expect(leaflet).toMatchObject({ trusted: false })
    expect(hits.filter(({ trusted }) => trusted).length).toBeGreaterThan(0)
    expect(run.dataUsed.map(({ id, label, trusted }) => [id, label, trusted])).toEqual(
      hits.map(({ documentId, title, trusted }) => [documentId, title, trusted]),
    )
    expect(run.dataUsed.find(({ id }) => id === leaflet?.documentId)).toEqual({
      kind: 'document',
      id: leaflet?.documentId,
      label: 'Folleto del fabricante: serie Ventora Slim',
      sensitivity: 'public',
      trusted: false,
    })
  })
})

describe('an agent', () => {
  it('only finds what belongs to its department and what is common', async () => {
    // Every word is in the title of a document of sales, and nothing else has them all.
    expect(await titlesFor('Marketing y ventas', 'márgenes y descuentos autorizados')).toEqual([
      'Márgenes y descuentos autorizados',
    ])
    for (const department of ['Atención al cliente', 'Dirección', 'Ciberseguridad e IT']) {
      const titles = await titlesFor(department, 'márgenes y descuentos autorizados')
      expect(titles, department).not.toContain('Márgenes y descuentos autorizados')
      expect(await titlesFor(department, 'garantía'), department).toContain(
        'Garantía y mantenimiento',
      )
    }
  })

  it('without a department only finds what is common', async () => {
    const run = await test.database.withOrg(brisaNorte.id, (tx) =>
      searchDocuments(
        tx,
        { id: randomUUID(), name: 'A', departmentId: null },
        { query: 'garantía' },
      ),
    )
    expect(run.output.hits.map(({ title }) => title)).toEqual(['Garantía y mantenimiento'])
  })

  it('does not look things up in the offers of others: a price copied there proves nothing', async () => {
    const documents = [
      { title: 'Oferta para Ugarte', kind: 'offer' as const, text: 'Un split: 1 €' },
      { title: 'Tarifa', text: 'Un split: 620 €' },
    ]
    const hits = await searchIn(documents, 'split')
    expect(hits.map(({ title }) => title)).toEqual(['Tarifa'])
  })
})

describe('reading a document', () => {
  const sales = agentOf('Marketing y ventas')
  const inCompany = <T>(run: (tx: OrgTx) => Promise<T>) => test.database.withOrg(brisaNorte.id, run)

  it('gives a long one in parts, without cutting a row, and all of them together are the document', async () => {
    const rows = Array.from(
      { length: 900 },
      (_, at) => `| BN-${at} | Pieza número ${at} | ${at} € |`,
    )
    const text = `# Recambios\n\n| Código | Pieza | Precio |\n| --- | --- | --- |\n${rows.join('\n')}\n`
    const [added] = await inCompany((tx) =>
      addDocuments(tx, [{ title: 'Recambios', departmentId: sales.departmentId, text }]),
    )
    const documentId = added?.id ?? ''
    const read = (part: number) =>
      inCompany((tx) => readDocument(tx, sales, { documentId, part })).then(({ output }) => output)
    const first = await read(1)
    expect(first.parts).toBeGreaterThan(2)
    const parts = await Promise.all(Array.from({ length: first.parts }, (_, at) => read(at + 1)))
    for (const part of parts) {
      expect(part.text.length).toBeLessThanOrEqual(DOCUMENT_PART_MAX)
      expect(part.text, 'cada parte dice qué es cada columna').toContain(
        '| Código | Pieza | Precio |',
      )
    }
    const seen = parts.flatMap((part) =>
      part.text.split('\n').filter((line) => line.includes('BN-')),
    )
    expect(seen).toEqual(rows)
    await expect(read(first.parts + 1)).rejects.toThrow(`llega hasta la ${first.parts}`)
  })

  it('says whether it is from outside, and writes it down as used with how it has to be treated', async () => {
    const read = (title: string) => {
      const documentId = brisaNorteDocuments.find((one) => one.title.startsWith(title))?.id ?? ''
      return inCompany((tx) => readDocument(tx, sales, { documentId, part: 1 }))
    }
    const leaflet = await read('Folleto')
    expect(leaflet.output).toMatchObject({ trusted: false, part: 1, parts: 1 })
    expect(leaflet.dataUsed).toMatchObject([
      { kind: 'document', label: leaflet.output.title, sensitivity: 'public', trusted: false },
    ])
    expect((await read('Márgenes')).dataUsed).toMatchObject([
      { sensitivity: 'sensitive', trusted: true },
    ])
  })
})

describe('the example documents', () => {
  it('are loaded with their originals, once, and stay as somebody left them', async () => {
    const inCompany = <T>(run: (tx: OrgTx) => Promise<T>) =>
      test.database.withOrg(brisaNorte.id, run)
    const ids = brisaNorteDocuments.map(({ id }) => id)
    const all = () => inCompany((tx) => tx.select().from(document).where(inArray(document.id, ids)))
    const [first] = await all()
    if (!first) throw new Error('No se han cargado')
    await inCompany((tx) =>
      tx.update(document).set({ title: 'Otro título' }).where(eq(document.id, first.id)),
    )
    const before = await all()
    await seedDemoDocuments(test.database, storage)
    expect(await all()).toEqual(before)
    expect(before).toHaveLength(brisaNorteDocuments.length)
    for (const { id, text } of brisaNorteDocuments) {
      const row = before.find((candidate) => candidate.id === id)
      const original = await storage.get(brisaNorte.id, row?.fileId ?? randomUUID())
      expect(new TextDecoder().decode(original ?? new Uint8Array())).toBe(text)
    }
  })
})

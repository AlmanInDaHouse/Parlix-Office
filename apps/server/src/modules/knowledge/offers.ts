import {
  type ContextPart,
  type DataUsed,
  DOCUMENT_PART_MAX,
  type OfferDraft,
  TOOLS,
} from '@office/contracts'
import type { OrgTx } from '../../db/index.ts'
import { ApiFailure, type Issue } from '../../http/failure.ts'
import type { StoragePort } from '../../ports/storage.ts'
import { writeAudit } from '../audit/index.ts'
import { toTable } from './csv.ts'
import { addDocument, type DocumentRow, keepFile, readText, rowsOf } from './documents.ts'
import { splitText } from './passages.ts'
import { amountsIn, findPrices } from './prices.ts'
import { tidyLine } from './tidy.ts'
import { reachOfAgent, type ToolAgent, type ToolRun, toDataUsed } from './tools.ts'
import { toSearchable } from './words.ts'

/** What only the turn that calls the tool knows. */
export interface OfferTurn {
  storage: StoragePort
  taskId: string | null
  /** All that the agent has in front: what it was given to begin with and what its tools brought. */
  parts: readonly Pick<ContextPart, 'trusted'>[]
  dataUsed: readonly DataUsed[]
}

/** The general rate. Neither the agent nor a document has a say in it. */
const VAT_PERCENT = 21n

/**
 * Keeps an offer. The agent says what and how much; code makes sure that each price is in the document
 * it says it comes from, adds everything up and writes it. It is not sent and it closes nothing.
 */
export async function prepareOffer(
  tx: OrgTx,
  agent: ToolAgent,
  draft: OfferDraft,
  { storage, taskId, parts, dataUsed }: OfferTurn,
): Promise<ToolRun<'offers.prepare'>> {
  const { departmentId } = agent
  if (departmentId === null) {
    // It would be a common document, and those are read by the whole company.
    throw new ApiFailure('forbidden', 'Una oferta solo la prepara un agente de un departamento.')
  }
  const offer = tidyDraft(draft)
  const { lines, documents } = await checkOffer(tx, agent, offer)
  const sums = addUp(lines)
  const used = [...dataUsed, ...documents.map(toDataUsed)]
  const trusted = [...parts, ...used].every((piece) => piece.trusted)
  const sensitivity = used.some((data) => data.sensitivity === 'sensitive')
    ? 'sensitive'
    : 'internal'
  const text = writeOffer(offer, lines, sums, { agent, trusted })

  const row = await keepFile(tx, storage, new TextEncoder().encode(text), async (fileId) => {
    const row = await addDocument(
      tx,
      {
        kind: 'offer',
        title: offer.title,
        departmentId,
        sensitivity,
        trusted,
        format: 'text/markdown',
        fileId,
        createdBy: { type: 'agent', id: agent.id, label: agent.name },
        taskId,
      },
      splitText(text, DOCUMENT_PART_MAX),
    )
    await writeAudit(tx, {
      actor: row.createdBy,
      action: 'offer.prepared',
      subject: { type: 'document', id: row.id, label: row.title },
      departmentId,
      data: {
        totalEur: toEuros(sums.base),
        documentIds: documents.map(({ id }) => id),
        sensitivity,
        trusted,
      },
    })
    return row
  })
  return {
    output: { documentId: row.id, title: row.title, totalEur: toEuros(sums.base) },
    dataUsed: documents.map(toDataUsed),
  }
}

/** Everything in one line: nothing the agent writes can start a title, a row or a section. */
const tidyDraft = ({ title, client, lines, conditions, assumptions }: OfferDraft): OfferDraft => ({
  title: tidyLine(title),
  client: { name: tidyLine(client.name), company: client.company && tidyLine(client.company) },
  lines: lines.map((line) => ({
    ...line,
    concept: tidyLine(line.concept),
    unit: tidyLine(line.unit),
  })),
  conditions: conditions.map(tidyLine).filter(Boolean),
  assumptions: assumptions.map(tidyLine).filter(Boolean),
})

interface Line {
  concept: string
  unit: string
  /** In thousandths, and the money in cents: whole numbers, which add up exactly. */
  quantity: bigint
  price: bigint
  amount: bigint
  /** The document that gives the price, and what it says there. */
  title: string
  source: string
}

/**
 * The lines with their amounts, or everything that is wrong at once, so that the agent does not find
 * it out one by one.
 */
async function checkOffer(tx: OrgTx, agent: ToolAgent, offer: OfferDraft) {
  const problems: Issue[] = []
  const texts = textsOf(offer).map((text) => ({ ...text, amounts: amountsIn(text.text) }))
  const wanted = new Set(
    [
      ...offer.lines.map(({ unitPriceEur }) => toUnits(unitPriceEur, 2)),
      ...texts.flatMap(({ amounts }) => amounts.map(({ cents }) => cents)),
    ].filter((cents) => cents !== null),
  )
  const cited = await rowsOf(
    tx,
    offer.lines.map(({ documentId }) => documentId),
    reachOfAgent(agent),
  )
  const prices = new Map<string, Map<bigint, string[]>>()
  for (const row of cited.values()) {
    if (!whyNot(row)) prices.set(row.id, findPrices(await readText(tx, row.id), wanted))
  }

  if (!offer.title) problems.push({ path: ['title'], message: 'Falta el título.' })
  const lines = offer.lines.flatMap(
    ({ concept, unit, documentId, ...line }, index): Line | never[] => {
      const wrong = (field: string, message: string) => {
        problems.push({
          path: ['lines', index, field],
          message: `${nameOf(offer, index)}: ${message}`,
        })
        return []
      }
      if (!concept) return wrong('concept', 'no dice qué es.')
      const row = cited.get(documentId)
      const why = whyNot(row)
      if (!row || why) return wrong('documentId', why ?? '')
      const quantity = toUnits(line.quantity, 3)
      if (quantity === null) return wrong('quantity', 'la cantidad tiene más de tres decimales.')
      const price = toUnits(line.unitPriceEur, 2)
      if (price === null) return wrong('unitPriceEur', 'el precio tiene más de dos decimales.')
      const sources = prices.get(row.id)?.get(price)
      if (!sources) {
        return wrong(
          'unitPriceEur',
          `${money(price)} no es un precio de «${row.title}», o no está claro. Copia el que pone.`,
        )
      }
      const amount = divide(quantity * price, 1000n)
      const source = closestTo(concept, sources)
      return { concept, unit, quantity, price, amount, title: row.title, source }
    },
  )
  // An amount in the middle of a sentence is one more price that the client reads.
  const known = new Set([...prices.values()].flatMap((found) => [...found.keys()]))
  for (const { where, path, amounts } of texts) {
    for (const { cents, written } of amounts) {
      if (cents !== null && known.has(cents)) continue
      const message = `${where}: ${written} no es un precio de los documentos citados, o no está claro. Las sumas se hacen solas.`
      problems.push({ path, message })
    }
  }
  if (problems.length > 0) {
    const all = problems.map(({ message }) => message).join(' ')
    throw new ApiFailure('invalid', `La oferta no se ha guardado. ${all}`, problems)
  }
  return { lines, documents: [...cited.values()] }
}

/** Why the prices of a document cannot be used. Null when they can. */
function whyNot(row: DocumentRow | undefined): string | null {
  if (!row) return 'ese documento no existe, o no puedes leerlo.'
  if (row.kind !== 'reference') return `«${row.title}» es otra oferta, y de ahí no salen precios.`
  if (!row.trusted) return `«${row.title}» es de fuera de la empresa, y sus precios no valen.`
  return null
}

const nameOf = ({ lines }: OfferDraft, index: number) => {
  const concept = lines[index]?.concept
  return `Línea ${index + 1}${concept ? `, «${concept}»` : ''}`
}

/** Everything in the offer that is not a number. */
const textsOf = (offer: OfferDraft) => [
  { where: 'Título', path: ['title'], text: offer.title },
  {
    where: 'Cliente',
    path: ['client'],
    text: `${offer.client.name}, ${offer.client.company ?? ''}`,
  },
  ...offer.lines.map(({ concept, unit }, index) => ({
    where: nameOf(offer, index),
    path: ['lines', index, 'concept'],
    text: `${concept}, ${unit}`,
  })),
  ...offer.conditions.map((text, index) => ({
    where: `Condición ${index + 1}`,
    path: ['conditions', index],
    text,
  })),
  ...offer.assumptions.map((text, index) => ({
    where: `Suposición ${index + 1}`,
    path: ['assumptions', index],
    text,
  })),
]

/** The same price can be in several places. The one that shares most words is the one it means. */
function closestTo(concept: string, sources: string[]): string {
  const words = new Set(toSearchable(concept).split(' '))
  const shared = (source: string) =>
    new Set(
      toSearchable(source)
        .split(' ')
        .filter((word) => words.has(word)),
    ).size
  return sources.reduce((best, source) => (shared(source) > shared(best) ? source : best))
}

/** 620.5 → 62050. Null when it has more decimals than that: rounding it would be changing it. */
function toUnits(value: number, decimals: number): bigint | null {
  const written = value.toFixed(decimals)
  return Number(written) === value ? BigInt(written.replace('.', '')) : null
}
const toEuros = (cents: bigint) => Number(cents) / 100

/** Half a cent goes up. */
const divide = (value: bigint, by: bigint) => (value + by / 2n) / by

interface Sums {
  base: bigint
  vat: bigint
}

function addUp(lines: Line[]): Sums {
  const base = lines.reduce((total, { amount }) => total + amount, 0n)
  if (!TOOLS['offers.prepare'].output.shape.totalEur.safeParse(toEuros(base)).success) {
    throw new ApiFailure(
      'invalid',
      `La oferta no se ha guardado: suma demasiado, ${money(base)}. Revisa las cantidades.`,
    )
  }
  return { base, vat: divide(base * VAT_PERCENT, 100n) }
}

const inEuros = new Intl.NumberFormat('es-ES', {
  style: 'currency',
  currency: 'EUR',
  useGrouping: 'always',
})
const money = (cents: bigint) => inEuros.format(toEuros(cents))
const inUnits = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 3, useGrouping: 'always' })
const day = new Intl.DateTimeFormat('es-ES', { dateStyle: 'long', timeZone: 'Europe/Madrid' })

function writeOffer(
  { title, client, conditions, assumptions }: OfferDraft,
  lines: Line[],
  { base, vat }: Sums,
  { agent, trusted }: { agent: ToolAgent; trusted: boolean },
): string {
  const table = toTable([
    ['Concepto', 'Cantidad', 'Precio', 'Importe'],
    ...lines.map(({ concept, unit, quantity, price, amount }) => [
      concept,
      `${inUnits.format(Number(quantity) / 1000)} ${unit}`,
      money(price),
      money(amount),
    ]),
  ])
  const list = (items: string[]) => items.map((item) => `- ${item}\n`).join('')
  const section = (name: string, items: string[]) =>
    items.length > 0 ? `## ${name}\n\n${list(items)}` : ''
  return [
    `# ${title}\n`,
    `Para ${[client.name, client.company].filter(Boolean).join(', de ') || 'el cliente'}. ${day.format(new Date())}.\n`,
    table,
    list([
      `Total sin IVA: ${money(base)}`,
      `IVA (${VAT_PERCENT} %): ${money(vat)}`,
      `Total con IVA: ${money(base + vat)}`,
    ]),
    section('Condiciones', conditions),
    section('Suposiciones', assumptions),
    '## Para revisarla\n',
    'Esta parte es para la empresa, no para el cliente.\n',
    list([
      `La ha preparado ${agent.name}, que es una IA. La venta la cierra una persona.`,
      ...(trusted
        ? []
        : [
            'Se ha preparado con datos de fuera de la empresa, como lo que pide el cliente. Compruébalos.',
          ]),
      ...lines.map(
        ({ concept, price, title, source }) =>
          `${concept}, ${money(price)}: en «${title}» pone «${source}».`,
      ),
    ]),
  ]
    .filter(Boolean)
    .join('\n')
}

import {
  type ContextPart,
  type DataUsed,
  DOCUMENT_PART_MAX,
  type OfferDraft,
  TOOLS,
} from '@office/contracts'
import type { OrgTx } from '../../db/index.ts'
import { ApiFailure } from '../../http/failure.ts'
import { explainIssue } from '../../http/issues.ts'
import type { StoragePort } from '../../ports/storage.ts'
import { quoted, writeAudit } from '../audit/index.ts'
import { offerInWords } from './audit-words.ts'
import { checkOffer, type Line } from './check-offer.ts'
import { toTable } from './csv.ts'
import { addDocument, keepFile, rowsOf } from './documents.ts'
import { divide, money, toEuros } from './euros.ts'
import { splitText } from './passages.ts'
import { tidyLine } from './tidy.ts'
import { type ToolAgent, type ToolRun, toDataUsed } from './tools.ts'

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
  const offer = tidyDraft(toDraft(draft))
  const { lines, documents, notices } = await checkOffer(tx, agent, offer)
  const sums = addUp(lines)
  const used = [...dataUsed, ...documents.map(toDataUsed)]
  const trusted = [...parts, ...used].every((piece) => piece.trusted)
  // Also as they are now: somebody may have made one of them sensitive since the agent read it.
  const idsRead = used.flatMap(({ kind, id }) => (kind === 'document' ? id : []))
  const now = [...(await rowsOf(tx, idsRead, null)).values()]
  const sensitivity = [...used, ...now].some((data) => data.sensitivity === 'sensitive')
    ? 'sensitive'
    : 'internal'
  const text = writeOffer(offer, lines, sums, { agent, trusted, notices })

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
        sourceIds: documents.map(({ id }) => id),
      },
      splitText(text, DOCUMENT_PART_MAX),
    )
    await writeAudit(tx, {
      topic: 'documents',
      actor: row.createdBy,
      action: 'offer.prepared',
      text: `ha preparado la oferta ${quoted(row.title)}`,
      details: offerInWords(money(sums.base), documents),
      taskId,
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

/** Not everybody who calls it has checked what a model has written, and minus nine units is a gift. */
function toDraft(draft: OfferDraft): OfferDraft {
  const { success, data, error } = TOOLS['offers.prepare'].input.safeParse(draft, {
    error: explainIssue,
  })
  if (success) return data
  const issues = error.issues.map(({ path, message }) => ({ path: path.map(String), message }))
  const all = issues.map(({ path, message }) => `${path.join('.') || 'oferta'}: ${message}`)
  throw new ApiFailure('invalid', `La oferta no se ha guardado. ${all.join(' ')}`, issues)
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
  conditions: conditions.map(tidyItem).filter(Boolean),
  assumptions: assumptions.map(tidyItem).filter(Boolean),
})
/** An item of a list can have a title of its own, if it starts like one. */
const tidyItem = (text: string) => tidyLine(text).replace(/^[#>\s]+/, '')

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

const inUnits = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 3, useGrouping: 'always' })
const day = new Intl.DateTimeFormat('es-ES', { dateStyle: 'long', timeZone: 'Europe/Madrid' })

function writeOffer(
  { title, client, conditions, assumptions }: OfferDraft,
  lines: Line[],
  { base, vat }: Sums,
  { agent, trusted, notices }: { agent: ToolAgent; trusted: boolean; notices: string[] },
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
    // Before the rest: a price that is not the right one reads just like all the others.
    notices.length > 0
      ? `**Antes de enviarla, mira esto:**\n\n${list(notices)}\n**De dónde sale:**\n`
      : '',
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

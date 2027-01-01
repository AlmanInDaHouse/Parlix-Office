import type { DataUsed, ToolInput, ToolName, ToolOutput } from '@office/contracts'
import type { OrgTx } from '../../db/index.ts'
import { type DocumentRow, findDocument, readPart, rowsOf } from './documents.ts'
import { findDocuments, type Reach } from './search.ts'

/** Whoever calls a tool. It comes from the turn, never from what the model writes. */
export interface ToolAgent {
  id: string
  name: string
  departmentId: string | null
}

/** What goes back to the model and what has to be written down as used, with how to treat it. */
export interface ToolRun<T extends ToolName> {
  output: ToolOutput<T>
  dataUsed: DataUsed[]
}

/** An agent reads what belongs to its department and what is common. Without one, only the latter. */
export const reachOfAgent = ({ departmentId }: ToolAgent): Reach =>
  departmentId === null ? [] : [departmentId]

export const toDataUsed = ({ id, title, sensitivity, trusted }: DocumentRow): DataUsed => ({
  kind: 'document',
  id,
  label: title,
  sensitivity,
  trusted,
})

export async function searchDocuments(
  tx: OrgTx,
  agent: ToolAgent,
  { query }: ToolInput<'documents.search'>,
): Promise<ToolRun<'documents.search'>> {
  const reach = reachOfAgent(agent)
  const found = await findDocuments(tx, { query, reach, kind: 'reference' })
  const rows = await rowsOf(
    tx,
    found.map(({ documentId }) => documentId),
    reach,
  )
  const hits = found.flatMap((hit) => {
    const row = rows.get(hit.documentId)
    return row ? [{ hit, row }] : []
  })
  return {
    output: {
      hits: hits.map(({ hit, row }) => ({ ...hit, title: row.title, trusted: row.trusted })),
    },
    dataUsed: hits.map(({ row }) => toDataUsed(row)),
  }
}

export async function readDocument(
  tx: OrgTx,
  agent: ToolAgent,
  { documentId, part }: ToolInput<'documents.read'>,
): Promise<ToolRun<'documents.read'>> {
  const row = await findDocument(tx, documentId, reachOfAgent(agent))
  const { text, parts } = await readPart(tx, row.id, part)
  return {
    output: { documentId: row.id, title: row.title, part, parts, text, trusted: row.trusted },
    dataUsed: [toDataUsed(row)],
  }
}

/**
 * All of a document, part by part, for whoever has to look at it because of what they are doing and not of
 * where they are: it is code who decides that, never a model. Nothing, when it has been deleted.
 */
export async function readWholeDocument(
  tx: OrgTx,
  documentId: string,
): Promise<ToolRun<'documents.read'>[]> {
  const row = (await rowsOf(tx, [documentId], null)).get(documentId)
  if (!row) return []
  const all: ToolRun<'documents.read'>[] = []
  for (let part = 1, parts = 1; part <= parts; part++) {
    const read = await readPart(tx, row.id, part)
    parts = read.parts
    all.push({
      output: { documentId: row.id, title: row.title, trusted: row.trusted, part, ...read },
      dataUsed: [toDataUsed(row)],
    })
  }
  return all
}

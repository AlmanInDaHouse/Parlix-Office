import { randomUUID } from 'node:crypto'
import type { EventActor } from '@office/contracts'
import type { DocumentCard, DocumentFormat, DocumentInput } from '@office/contracts/api'
import { and, eq, inArray, max, sql } from 'drizzle-orm'
import { isUuid, type OrgTx } from '../../db/index.ts'
import { ApiFailure } from '../../http/failure.ts'
import type { StoragePort } from '../../ports/storage.ts'
import { type Passage, toPart, toPassages } from './passages.ts'
import { findDocuments, inReach, type Reach, titleToSearch, toSearchable } from './search.ts'
import { document, documentPassage } from './tables.ts'

export type DocumentRow = typeof document.$inferSelect

export interface NewDocument extends DocumentInput {
  id?: string
  kind: DocumentCard['kind']
  format: DocumentFormat
  /** What agents will read of it. */
  text: string
  /** The original, which has to be kept before its document is written down. */
  fileId: string
  createdBy: EventActor
  taskId: string | null
}

/**
 * Keeps an original and then writes down whatever has it. A file without a row can be thrown away some
 * day, but a row without its file would be a lie: that is why it is only removed when what goes after
 * it fails here, with the transaction still open. If what fails is the commit, nobody knows if it is
 * written down, and it stays.
 */
export async function keepFile<T>(
  tx: OrgTx,
  storage: StoragePort,
  content: Uint8Array,
  write: (fileId: string) => Promise<T>,
): Promise<T> {
  const fileId = await storage.put(tx.orgId, content)
  try {
    return await write(fileId)
  } catch (error) {
    await removeFile(storage, tx.orgId, fileId)
    throw error
  }
}

/** The document is already gone. If its file does not go, it is not worth a failure, but it is told. */
export async function removeFile(storage: StoragePort, orgId: string, fileId: string) {
  try {
    await storage.remove(orgId, fileId)
  } catch (error) {
    console.error(`No se ha podido borrar el fichero ${fileId} de ${orgId}`, error)
  }
}

/** Far more than a document has. Each passage is a row, and somebody could make them by the million. */
const PASSAGES_MAX = 30_000

export async function addDocument(
  tx: OrgTx,
  { text, id = randomUUID(), ...fields }: NewDocument,
): Promise<DocumentRow> {
  const passages = toPassages(text)
  if (passages.length > PASSAGES_MAX) {
    throw new ApiFailure(
      'invalid',
      'Este documento tiene demasiados apartados. Divídelo en varios.',
    )
  }
  const [row] = await tx
    .insert(document)
    .values({ ...fields, id, characters: text.length, titleSearch: titleToSearch(fields.title) })
    .returning()
  if (!row) throw new Error('El documento no se ha guardado')
  await addPassages(tx, id, passages)
  return row
}

/** All in one go: a long document has thousands. */
async function addPassages(tx: OrgTx, documentId: string, passages: Passage[]) {
  const rows = passages.map(({ part, headings, context, text }, position) => ({
    position,
    part,
    context,
    text,
    headings: toSearchable(headings),
    words: toSearchable(context + text),
  }))
  await tx.execute(sql`
    INSERT INTO ${documentPassage} (document_id, position, part, context, text, search)
    SELECT ${documentId}, position, part, context, text,
      setweight(to_tsvector('spanish', headings), 'B') || to_tsvector('spanish', words)
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb)
      AS passage (position int, part int, context text, text text, headings text, words text)`)
}

export const toCard = (row: DocumentRow, excerpt: string | null = null): DocumentCard => ({
  id: row.id,
  title: row.title,
  departmentId: row.departmentId,
  sensitivity: row.sensitivity,
  trusted: row.trusted,
  kind: row.kind,
  format: row.format,
  characters: row.characters,
  createdBy: row.createdBy,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
  taskId: row.taskId,
  excerpt,
})

/** By title. With `q`, only what a search finds, in its order. */
export async function listDocuments(
  tx: OrgTx,
  {
    reach,
    kind,
    q,
  }: { reach: Reach; kind?: DocumentCard['kind'] | undefined; q?: string | undefined },
): Promise<DocumentCard[]> {
  if (q) {
    // Without saying which, the ones agents consult: a search has to give the same as theirs.
    const found = await findDocuments(tx, { query: q, reach, kind: kind ?? 'reference' })
    const rows = await rowsOf(
      tx,
      found.map(({ documentId }) => documentId),
      reach,
    )
    return found.flatMap(({ documentId, excerpt }) => {
      const row = rows.get(documentId)
      return row ? [toCard(row, excerpt)] : []
    })
  }
  const rows = await tx
    .select()
    .from(document)
    .where(and(inReach(reach), kind && eq(document.kind, kind)))
    // On its own, Postgres orders here by bytes: «Ángel» would come after «Zeta».
    .orderBy(sql`${document.title} COLLATE "es-x-icu"`, document.id)
  return rows.map((row) => toCard(row))
}

/** The ones that are within reach. The others do not come back, as if they did not exist. */
export async function rowsOf(
  tx: OrgTx,
  ids: string[],
  reach: Reach,
): Promise<Map<string, DocumentRow>> {
  const areThey = and(inArray(document.id, ids), inReach(reach))
  const rows = ids.length > 0 ? await tx.select().from(document).where(areThey) : []
  return new Map(rows.map((row) => [row.id, row]))
}

/**
 * A document within reach. One of another department, one of another company and one that does not
 * exist fail in the same way: the answer cannot be used to find out which there are.
 */
export async function findDocument(
  tx: OrgTx,
  id: string,
  reach: Reach,
  { lock = false } = {},
): Promise<DocumentRow> {
  const isIt = and(eq(document.id, id), inReach(reach))
  const asked = tx.select().from(document).where(isIt)
  const [row] = isUuid(id) ? await (lock ? asked.for('update') : asked) : []
  if (!row) throw new ApiFailure('not_found', 'Ese documento no existe, o no puedes leerlo.')
  return row
}

/** The whole text, just as it was read from its file. */
export async function readText(tx: OrgTx, documentId: string): Promise<string> {
  const { rows } = await tx.execute<{ text: string }>(sql`
    SELECT coalesce(string_agg(text, '' ORDER BY position), '') AS text
    FROM ${documentPassage} WHERE document_id = ${documentId}`)
  return rows[0]?.text ?? ''
}

export async function readPart(tx: OrgTx, documentId: string, part: number) {
  const inDocument = eq(documentPassage.documentId, documentId)
  const [whole] = await tx
    .select({ parts: max(documentPassage.part) })
    .from(documentPassage)
    .where(inDocument)
  const passages = await tx
    .select({ context: documentPassage.context, text: documentPassage.text })
    .from(documentPassage)
    .where(and(inDocument, eq(documentPassage.part, part)))
    .orderBy(documentPassage.position)
  const parts = whole?.parts ?? 0
  if (passages.length === 0) {
    throw new ApiFailure(
      'not_found',
      `Ese documento no tiene parte ${part}: llega hasta la ${parts}.`,
    )
  }
  return { text: toPart(passages), parts }
}

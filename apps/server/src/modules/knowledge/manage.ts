import { type DocumentCard, DocumentInput, type DocumentUpload } from '@office/contracts/api'
import { eq, sql } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { requirePermission } from '../../http/api.ts'
import type { OrgContext } from '../../http/context.ts'
import { ApiFailure } from '../../http/failure.ts'
import type { StoragePort } from '../../ports/storage.ts'
import { quoted, writeAudit } from '../audit/index.ts'
import { listDepartmentCards } from '../org/index.ts'
import { documentChangesInWords, documentInWords } from './audit-words.ts'
import {
  type AskedFor,
  addDocument,
  type DocumentRow,
  findDocument,
  keepFile,
  madeFor,
  removeFile,
  rowsOf,
  toCard,
} from './documents.ts'
import { readApart } from './read-apart.ts'
import { type Reach, titleToSearch } from './search.ts'
import { document } from './tables.ts'
import { tidyLine } from './tidy.ts'

/**
 * What somebody can read: the documents of the departments whose work they read, and the common ones,
 * which are for everybody. That is why nowhere is not a refusal here.
 */
export function reachOfReader({ session }: Pick<OrgContext, 'session'>): Reach {
  const grants = session.grants.filter(({ permission }) => permission === 'work.read')
  const everywhere = grants.some(({ departmentIds }) => departmentIds === null)
  return everywhere ? null : grants.flatMap(({ departmentIds }) => departmentIds ?? [])
}

/**
 * Which of these somebody could open by themselves, and what they are called, in the same order. One that has been
 * deleted, nobody.
 */
export async function documentsOpenTo(
  tx: OrgTx,
  context: Pick<OrgContext, 'session'>,
  ids: readonly string[],
  askedFor: AskedFor,
): Promise<Map<string, string>> {
  const also = madeFor(context.session, askedFor)
  const rows = await rowsOf(tx, [...ids], reachOfReader(context), also)
  return new Map(ids.flatMap((id) => rows.get(id) ?? []).map(({ id, title }) => [id, title]))
}

/** One to read it, for whoever can or has asked for it. Changing it is something else. */
export const openDocument = (
  tx: OrgTx,
  context: Pick<OrgContext, 'session'>,
  documentId: string,
  askedFor: AskedFor,
): Promise<DocumentRow> =>
  findDocument(tx, documentId, reachOfReader(context), {
    also: madeFor(context.session, askedFor),
  })

export async function uploadDocument(
  context: OrgContext,
  storage: StoragePort,
  { fileName, contentBase64, ...input }: DocumentUpload,
): Promise<DocumentCard> {
  requirePermission(context, 'knowledge.edit', input.departmentId)
  const fields = { ...input, title: titleFrom(input.title) }
  const content = Buffer.from(contentBase64, 'base64')
  const text = await readApart(content, input.format)
  return context.run(async (tx) => {
    await requireDepartment(tx, input.departmentId)
    return keepFile(tx, storage, content, async (fileId) => {
      const row = await addDocument(
        tx,
        { ...fields, kind: 'reference', fileId, createdBy: context.actor, taskId: null },
        text,
      )
      await writeAudit(tx, {
        topic: 'documents',
        actor: context.actor,
        action: 'document.uploaded',
        text: `ha subido el documento ${quoted(row.title)}`,
        details: [...(await documentInWords(tx, row)), { label: 'Fichero', value: fileName }],
        subject: subjectOf(row),
        departmentId: row.departmentId,
        data: { ...inputOf(row), format: row.format, fileName, bytes: content.length },
      })
      return toCard(row)
    })
  })
}

export function updateDocument(
  context: OrgContext,
  documentId: string,
  input: DocumentInput,
): Promise<DocumentCard> {
  return context.run(async (tx) => {
    const before = await findEditable(tx, context, documentId)
    requirePermission(context, 'knowledge.edit', input.departmentId)
    await requireDepartment(tx, input.departmentId)
    const title = titleFrom(input.title)
    const [after] = await tx
      .update(document)
      .set({ ...input, title, titleSearch: titleToSearch(title), updatedAt: sql`now()` })
      .where(eq(document.id, before.id))
      .returning()
    if (!after) throw new Error('El documento no se ha guardado')
    await writeAudit(tx, {
      topic: 'documents',
      actor: context.actor,
      action: 'document.updated',
      text: `ha cambiado los datos del documento ${quoted(after.title)}`,
      details: await documentChangesInWords(tx, before, after),
      subject: subjectOf(after),
      departmentId: after.departmentId ?? before.departmentId,
      data: { before: inputOf(before), after: inputOf(after) },
    })
    return toCard(after)
  })
}

/** What an agent already read stays in its turn: «qué sabía cuando lo hizo» does not look here. */
export async function deleteDocument(
  context: OrgContext,
  storage: StoragePort,
  documentId: string,
): Promise<void> {
  const row = await context.run(async (tx) => {
    const row = await findEditable(tx, context, documentId)
    await tx.delete(document).where(eq(document.id, row.id))
    await writeAudit(tx, {
      topic: 'documents',
      actor: context.actor,
      action: 'document.deleted',
      text: `ha borrado el documento ${quoted(row.title)}`,
      details: await documentInWords(tx, row),
      subject: subjectOf(row),
      departmentId: row.departmentId,
      data: inputOf(row),
    })
    return row
  })
  await removeFile(storage, context.orgId, row.fileId)
}

export async function openOriginal(
  context: OrgContext,
  { storage, askedFor }: { storage: StoragePort; askedFor: AskedFor },
  documentId: string,
): Promise<{ row: DocumentRow; content: Uint8Array }> {
  const find = () =>
    context.run((tx) => openDocument(tx, context, documentId, askedFor), { readOnly: true })
  const row = await find()
  const content = await storage.get(context.orgId, row.fileId)
  if (!content) {
    // Unless somebody has deleted it since then, and then it is no longer there to be found.
    await find()
    console.error(`Falta el fichero ${row.fileId} del documento ${row.id}`)
    throw new ApiFailure('internal', 'El fichero original de este documento no está en su sitio.')
  }
  return { row, content }
}

/** Locked until the end, so that two people do not change it or delete it at the same time. */
async function findEditable(tx: OrgTx, context: OrgContext, documentId: string) {
  const row = await findDocument(tx, documentId, reachOfReader(context), { lock: true })
  requirePermission(context, 'knowledge.edit', row.departmentId)
  return row
}

async function requireDepartment(tx: OrgTx, departmentId: string | null) {
  if (departmentId === null) return
  const departments = await listDepartmentCards(tx)
  if (departments.some((department) => department.departmentId === departmentId)) return
  throw invalid('departmentId', 'Ese departamento no existe.')
}

function titleFrom(title: string): string {
  const line = tidyLine(title)
  if (!line) throw invalid('title', 'Escribe un título.')
  // Clean, it can be longer than it was: some letters are written with two.
  const { error } = DocumentInput.shape.title.safeParse(line)
  if (error) throw invalid('title', error.issues[0]?.message ?? 'No es válido.')
  return line
}

const invalid = (field: keyof DocumentInput, message: string) =>
  new ApiFailure('invalid', message, [{ path: [field], message }])

const subjectOf = ({ id, title }: DocumentRow) => ({ type: 'document', id, label: title })
const inputOf = ({ title, departmentId, sensitivity, trusted }: DocumentRow) => ({
  title,
  departmentId,
  sensitivity,
  trusted,
})

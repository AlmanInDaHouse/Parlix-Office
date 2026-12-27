import { randomUUID } from 'node:crypto'
import { DOCUMENT_PART_MAX } from '@office/contracts'
import type { OrgTx } from '../../src/db/index.ts'
import { addDocument, type NewDocument } from '../../src/modules/knowledge/documents.ts'
import { splitText } from '../../src/modules/knowledge/passages.ts'
import type { TestDatabase } from './harness.ts'
import { untilWaiting } from './waiting.ts'

type Fields = Partial<Omit<NewDocument, 'fileId'> & { text: string }>

/** Documents whose original does not matter: there is no file behind. */
export async function addDocuments(tx: OrgTx, documents: Fields[]) {
  const added = []
  for (const { text = 'Texto del documento.', ...fields } of documents) {
    const document = {
      title: 'Documento',
      departmentId: null,
      kind: 'reference' as const,
      format: 'text/plain' as const,
      sensitivity: 'internal' as const,
      trusted: true,
      createdBy: { type: 'system' as const, id: null, label: 'Prueba' },
      taskId: null,
      ...fields,
      fileId: randomUUID(),
    }
    added.push(await addDocument(tx, document, splitText(text, DOCUMENT_PART_MAX)))
  }
  return added
}

/** Deletes a document just when somebody has found it and is about to read what it says. */
export async function deleteWhileReading<T>(
  test: TestDatabase,
  documentId: string,
  read: () => Promise<T>,
): Promise<T> {
  const admin = await test.connect('admin')
  await admin.query('BEGIN')
  await admin.query('LOCK TABLE document_passage IN ACCESS EXCLUSIVE MODE')
  const reading = read()
  // In case it fails before anybody waits for it.
  reading.catch(() => {})
  await untilWaiting(test, 1)
  await admin.query('DELETE FROM document WHERE id = $1', [documentId])
  await admin.query('COMMIT')
  await admin.end()
  return reading
}

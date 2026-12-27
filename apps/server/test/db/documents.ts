import { randomUUID } from 'node:crypto'
import type { OrgTx } from '../../src/db/index.ts'
import { addDocument } from '../../src/modules/knowledge/documents.ts'

type Fields = Partial<Omit<Parameters<typeof addDocument>[1], 'fileId'>>

/** Documents whose original does not matter: there is no file behind. */
export async function addDocuments(tx: OrgTx, documents: Fields[]) {
  const added = []
  for (const fields of documents) {
    added.push(
      await addDocument(tx, {
        title: 'Documento',
        text: 'Texto del documento.',
        departmentId: null,
        kind: 'reference',
        format: 'text/plain',
        sensitivity: 'internal',
        trusted: true,
        createdBy: { type: 'system', id: null, label: 'Prueba' },
        taskId: null,
        ...fields,
        fileId: randomUUID(),
      }),
    )
  }
  return added
}

import { DOCUMENT_PART_MAX } from '@office/contracts'
import { brisaNorte, brisaNorteDocuments } from '@office/testkit'
import type { Database } from '../db/index.ts'
import { addDocument, keepFile, rowsOf } from '../modules/knowledge/documents.ts'
import { splitText } from '../modules/knowledge/passages.ts'
import type { StoragePort } from '../ports/storage.ts'

/** Loads the documents of the example company. Those that are already there stay as somebody left them. */
export async function seedDemoDocuments(database: Database, storage: StoragePort) {
  await database.withOrg(brisaNorte.id, async (tx) => {
    const there = await rowsOf(
      tx,
      brisaNorteDocuments.map(({ id }) => id),
      null,
    )
    for (const { text, ...fields } of brisaNorteDocuments) {
      if (there.has(fields.id)) continue
      await keepFile(tx, storage, new TextEncoder().encode(text), (fileId) =>
        addDocument(
          tx,
          {
            ...fields,
            fileId,
            kind: 'reference',
            format: 'text/markdown',
            createdBy: { type: 'system', id: null, label: 'Empresa de ejemplo' },
            taskId: null,
          },
          splitText(text, DOCUMENT_PART_MAX),
        ),
      )
    }
  })
}

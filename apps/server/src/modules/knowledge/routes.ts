import {
  DOCUMENT_MAX_BYTES,
  DOCUMENT_ORIGINAL_PATH,
  type DocumentFormat,
  knowledgeEndpoints,
} from '@office/contracts/api'
import { type Api, DONE } from '../../http/api.ts'
import { withFile } from '../../http/body.ts'
import type { StoragePort } from '../../ports/storage.ts'
import { type AskedFor, listDocuments, readText, toCard } from './documents.ts'
import {
  deleteDocument,
  documentsOpenTo,
  openDocument,
  openOriginal,
  reachOfReader,
  updateDocument,
  uploadDocument,
} from './manage.ts'

export function knowledgeRoutes(
  api: Api,
  { storage, askedFor }: { storage: StoragePort; askedFor: AskedFor },
) {
  api.route(knowledgeEndpoints.listDocuments, {}, async ({ query }, context) => {
    const { departmentId, kind, q } = query
    const own = reachOfReader(context)
    // Looking at a department is looking at what its agents consult: its documents and the common ones.
    const reach =
      departmentId === undefined
        ? own
        : [departmentId].filter((id) => own === null || own.includes(id))
    const documents = await context.run((tx) => listDocuments(tx, { reach, kind, q }), {
      readOnly: true,
    })
    return { documents }
  })

  api.route(knowledgeEndpoints.getDocument, {}, ({ params }, context) =>
    context.run(
      async (tx) => {
        const row = await openDocument(tx, context, params.documentId, askedFor)
        const sources = await documentsOpenTo(tx, context, row.sourceIds, askedFor)
        return {
          document: toCard(row),
          text: await readText(tx, row.id),
          sources: [...sources].map(([id, title]) => ({ id, title })),
        }
      },
      { readOnly: true },
    ),
  )

  const limit = withFile(DOCUMENT_MAX_BYTES)
  api.route(knowledgeEndpoints.uploadDocument, { limit }, ({ body }, context) =>
    uploadDocument(context, storage, body),
  )

  api.route(knowledgeEndpoints.updateDocument, {}, ({ params, body }, context) =>
    updateDocument(context, params.documentId, body),
  )

  api.route(knowledgeEndpoints.deleteDocument, {}, async ({ params }, context) => {
    await deleteDocument(context, storage, params.documentId)
    return DONE
  })

  const original = { method: 'get', path: DOCUMENT_ORIGINAL_PATH } as const
  api.stream(original, {}, async (c, context) => {
    const documentId = c.req.param('documentId') ?? ''
    const { row, content } = await openOriginal(context, { storage, askedFor }, documentId)
    // Somebody from outside may have written it. The browser keeps it and never gets to open it here,
    // whatever it says it is.
    return c.body(new Uint8Array(content), 200, {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': asAttachment(`${row.title}.${EXTENSION[row.format]}`),
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'X-Content-Type-Options': 'nosniff',
    })
  })
}

const EXTENSION: Record<DocumentFormat, string> = {
  'text/markdown': 'md',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'application/pdf': 'pdf',
}

/** The name goes twice: plain, and as RFC 5987 says for those that have accents. */
function asAttachment(name: string): string {
  const safe = name.replace(/[\\/:*?"<>|]+/g, ' ')
  const plain = safe.normalize('NFKD').replace(/[^ -~]/g, '')
  const exact = encodeURIComponent(safe).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  )
  return `attachment; filename="${plain}"; filename*=UTF-8''${exact}`
}

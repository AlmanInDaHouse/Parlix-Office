import * as z from 'zod'
import { DataUsed } from '../action.ts'
import { Id, IsoDateTime } from '../common.ts'
import { EventActor } from '../office-event.ts'
import { Done, endpoint } from './endpoint.ts'

const Title = z.string().trim().min(1).max(200)

export const DocumentFormat = z.enum(['text/markdown', 'text/plain', 'text/csv', 'application/pdf'])
export type DocumentFormat = z.infer<typeof DocumentFormat>

/** What whoever adds a document says about it. The rule of two reads the last two fields. */
export const DocumentInput = z.strictObject({
  title: Title,
  /** Null: agents of every department can consult it. */
  departmentId: Id.nullable(),
  sensitivity: DataUsed.shape.sensitivity,
  /** False when somebody outside the company wrote it. */
  trusted: z.boolean(),
})
export type DocumentInput = z.infer<typeof DocumentInput>

export const DocumentCard = z.strictObject({
  ...DocumentInput.shape,
  id: Id,
  /** `offer`: an agent prepared it for a client. `reference`: the ones agents consult. */
  kind: z.enum(['reference', 'offer']),
  format: DocumentFormat,
  characters: z.int().min(0),
  createdBy: EventActor,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  taskId: Id.nullable(),
  /** The passage that matches, when the list comes from a search. */
  excerpt: z.string().nullable(),
})
export type DocumentCard = z.infer<typeof DocumentCard>

/** Five megabytes of file, which is what fits in base64 here. */
export const DOCUMENT_MAX_BYTES = 5 * 1024 * 1024

export const DocumentUpload = z.strictObject({
  ...DocumentInput.shape,
  fileName: z.string().trim().min(1).max(200),
  format: DocumentFormat,
  contentBase64: z
    .base64()
    .max(Math.ceil(DOCUMENT_MAX_BYTES / 3) * 4, 'El fichero no puede pasar de 5 MB.'),
})
export type DocumentUpload = z.infer<typeof DocumentUpload>

/**
 * The file as it was uploaded, for whoever can read the document. It answers with the file, always
 * as a download: opened inside our web, somebody else's file could act in the name of whoever reads.
 */
export const DOCUMENT_ORIGINAL_PATH = '/api/documents/{documentId}/original'

const documentParams = z.strictObject({ documentId: Id })

export const knowledgeEndpoints = {
  listDocuments: endpoint({
    method: 'get',
    path: '/api/documents',
    summary: 'Documentos. Con `q`, los mismos y en el mismo orden que encuentra un agente',
    query: z.strictObject({
      departmentId: Id.optional(),
      kind: DocumentCard.shape.kind.optional(),
      q: z.string().trim().max(200).optional(),
    }),
    response: z.strictObject({ documents: z.array(DocumentCard) }),
  }),
  getDocument: endpoint({
    method: 'get',
    path: '/api/documents/{documentId}',
    summary: 'Un documento con su texto, tal como lo leen los agentes',
    params: documentParams,
    response: z.strictObject({
      document: DocumentCard,
      text: z.string(),
      /** Of an offer, the documents that its prices are in: of those, the ones that whoever asks can open. */
      sources: z.array(z.strictObject({ id: Id, title: z.string() })),
    }),
  }),
  uploadDocument: endpoint({
    method: 'post',
    path: '/api/documents',
    summary: 'Añade un documento',
    body: DocumentUpload,
    response: DocumentCard,
  }),
  updateDocument: endpoint({
    method: 'put',
    path: '/api/documents/{documentId}',
    summary: 'Cambia el título, el departamento o cómo se trata un documento',
    params: documentParams,
    body: DocumentInput,
    response: DocumentCard,
  }),
  deleteDocument: endpoint({
    method: 'delete',
    path: '/api/documents/{documentId}',
    summary: 'Borra un documento. Los agentes dejan de encontrarlo al momento',
    params: documentParams,
    response: Done,
  }),
}

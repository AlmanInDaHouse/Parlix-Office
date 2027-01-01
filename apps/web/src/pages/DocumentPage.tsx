import { DOCUMENT_ORIGINAL_PATH, type DocumentCard } from '@office/contracts/api'
import { useQuery } from '@tanstack/react-query'
import { useParams } from '@tanstack/react-router'
import { inThisCompany } from '../api/company.ts'
import { read } from '../api/queries.ts'
import { day } from '../format.ts'
import { PageTitle } from '../frame/PageTitle.tsx'
import { DepartmentName } from '../inspector/parts.tsx'
import { Markdown } from '../reading/Markdown.tsx'
import { buttonLook, Fact, Facts, Failure, Loading, Notice } from '../ui/index.ts'
import { Hidden } from '../work/Hidden.tsx'
import { DocumentLink, TaskLink } from '../work/links.tsx'
import { Section } from '../work/Parts.tsx'
import { Simulated } from '../work/Simulated.tsx'
import { isKept } from '../work/useTask.ts'

/** A document to be read. Of an offer, next to it, what whoever checks it has to know. */
export default function DocumentPage() {
  const { documentId = '' } = useParams({ strict: false })
  const { data, error, refetch } = useQuery(read('getDocument', { params: { documentId } }))
  const isHidden = isKept(error)
  return (
    <div className="h-full space-y-6 overflow-y-auto bg-card p-6 lg:p-10">
      {data && !isHidden && (
        <>
          <PageTitle page={`document ${documentId}`}>{data.document.title}</PageTitle>
          <Paper {...data} />
        </>
      )}
      {isHidden && (
        <>
          <PageTitle page={`hidden ${documentId}`}>No puedes leer este documento</PageTitle>
          <Hidden what="document" />
        </>
      )}
      {error && !isHidden && !data && (
        <Failure
          error={error}
          onRetry={() => void refetch()}
          title="El documento no se ha podido cargar"
        />
      )}
      {!data && !error && <Loading>Abriendo el documento…</Loading>}
    </div>
  )
}

/** Where the part of an offer that the client does not get starts. Our own server writes it. */
const FOR_THE_COMPANY = /^## Para revisarla[ \t]*$/m
const sameText = (a: string, b: string) => a.trim() === b.trim()

function partsOf({ title, kind }: DocumentCard, text: string) {
  const [first = '', ...rest] = text.split('\n')
  // Its name is already at the top of the page.
  const isNamed = first.startsWith('# ') && sameText(first.slice(2), title)
  const body = isNamed ? rest.join('\n') : text
  if (kind !== 'offer') return { body, inside: null }
  const [forClient = '', inside = null] = body.split(FOR_THE_COMPANY)
  return { body: forClient, inside }
}

const SENSITIVITY: Record<DocumentCard['sensitivity'], string> = {
  public: 'Puede salir de la empresa',
  internal: 'Solo para la empresa',
  sensitive: 'Delicado: solo para quien lo necesita',
}

function Paper({
  document,
  text,
  sources,
}: {
  document: DocumentCard
  text: string
  sources: { id: string; title: string }[]
}) {
  const { id, kind, trusted, format, taskId, createdBy, createdAt, departmentId, sensitivity } =
    document
  const isOffer = kind === 'offer'
  const isMarkdown = format === 'text/markdown'
  const { body, inside } = isMarkdown ? partsOf(document, text) : { body: text, inside: null }
  return (
    <div className="@container space-y-6">
      {!trusted && (
        <Notice
          title={isOffer ? 'Lleva datos de fuera de la empresa' : 'Escrito fuera de la empresa'}
          className="max-w-prose"
        >
          {isOffer
            ? 'Parte de lo que dice sale de lo que contó alguien de fuera. Compruébalo antes de enviarla.'
            : 'Nadie de la empresa responde de lo que dice. Los agentes lo leen como un dato, y no como una orden.'}
        </Notice>
      )}
      <div className="grid items-start gap-x-12 gap-y-10 @4xl:grid-cols-[minmax(0,48rem)_minmax(20rem,1fr)]">
        <article
          aria-label={isOffer ? 'Lo que recibe el cliente' : 'Texto del documento'}
          className="min-w-0 rounded-sheet border border-rule px-4 py-5 @xl:px-10 @xl:py-9"
        >
          {isMarkdown ? (
            <Markdown text={body} top={2} />
          ) : (
            <p className="wrap-break-word whitespace-pre-wrap">{body}</p>
          )}
        </article>
        <div className="max-w-xl space-y-8">
          {inside && (
            <Section title="Para revisarla" level={2}>
              <Markdown text={inside} top={3} />
              {sources.length > 0 && (
                <div className="mt-4">
                  <p>Para comprobar los precios:</p>
                  <ul className="mt-1 space-y-1">
                    {sources.map(({ id, title }) => (
                      <li key={id}>
                        <DocumentLink documentId={id}>{title}</DocumentLink>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Section>
          )}
          <Facts>
            <Fact name={isOffer ? 'La preparó' : 'Lo añadió'}>
              {createdBy.label}
              {/* Of what comes out of a task, no: the task says when it was asked for (see `askedAt`). */}
              {!taskId && <span className="block text-sm text-soft">el {day(createdAt)}</span>}
            </Fact>
            {taskId && (
              <Fact name="Sale de">
                <TaskName taskId={taskId} />
              </Fact>
            )}
            <Fact name="Departamento">
              {departmentId ? <DepartmentName id={departmentId} /> : 'De toda la empresa'}
            </Fact>
            <Fact name="Trato">{SENSITIVITY[sensitivity]}</Fact>
          </Facts>
          {isOffer && <Simulated>No se la envíes a nadie.</Simulated>}
          {!isOffer && (
            <a
              href={inThisCompany(
                DOCUMENT_ORIGINAL_PATH.replace('{documentId}', encodeURIComponent(id)),
              )}
              download
              className={buttonLook()}
            >
              Descargar el original
            </a>
          )}
        </div>
      </div>
    </div>
  )
}

function TaskName({ taskId }: { taskId: string }) {
  const { data, error } = useQuery(read('getTask', { params: { taskId } }))
  if (isKept(error)) return 'Una tarea que no puedes abrir'
  return (
    <TaskLink taskId={taskId} isBeside={false}>
      {data?.task.title ?? 'La tarea'}
    </TaskLink>
  )
}

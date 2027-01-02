import { can, type StepContext, type StepContextPart } from '@office/contracts/api'
import { useQuery } from '@tanstack/react-query'
import { read } from '../api/queries.ts'
import { useSession } from '../frame/session.ts'
import { Markdown } from '../reading/Markdown.tsx'
import { Safely } from '../reading/Safely.tsx'
import { Fact, Facts, Failure, Loading, Notice, SidePanel } from '../ui/index.ts'
import { type Block, readPart, toolNames } from './knew.ts'
import { DocumentLink } from './links.tsx'
import { Outside } from './Outside.tsx'
import { isKept } from './useTask.ts'

/** «Qué sabía cuando lo hizo»: all that an agent had in front for one step, and nothing else. */
export function Knew({
  taskId,
  stepId,
  stepTitle,
  onClose,
}: {
  taskId: string
  stepId: string
  stepTitle: string | undefined
  onClose: () => void
}) {
  const { data, error, refetch } = useQuery(read('getStepContext', { params: { taskId, stepId } }))
  const isHidden = isKept(error)
  const context = isHidden ? undefined : data
  return (
    <SidePanel
      kind={stepTitle}
      title={context ? `Qué sabía ${context.agentName}` : 'Qué sabía el agente'}
      onClose={onClose}
    >
      {context && <Context context={context} />}
      {error && isHidden && <Notice>{error.message}</Notice>}
      {error && !isHidden && !data && <Failure error={error} onRetry={() => void refetch()} />}
      {!data && !error && <Loading>Buscando lo que tenía delante…</Loading>}
    </SidePanel>
  )
}

function Context({ context: { parts, model, tools } }: { context: StepContext }) {
  const canDo = toolNames(tools)
  return (
    <div className="space-y-6">
      <p className="text-soft">
        Es todo lo que tenía delante, en el mismo orden. Lo que no está aquí, no lo sabía.
      </p>
      <ul className="divide-y divide-line border-line border-y">
        {together(parts).map((piece, index) => (
          <li key={index}>
            {typeof piece === 'number' ? (
              <Withheld count={piece} />
            ) : (
              <Safely text={piece.part.text}>
                <Piece part={piece.part} />
              </Safely>
            )}
          </li>
        ))}
      </ul>
      <Facts>
        <Fact name="Podía usar">
          {canDo.length > 0 ? canDo.join(', ') : 'Nada: solo contestar'}
        </Fact>
        <Fact name="Contestó">
          {model === 'simulado' ? 'El modelo simulado, que sigue un guion' : model}
        </Fact>
      </Facts>
    </div>
  )
}

/** Each one that can be read, and how many there were in between that cannot. */
function together(parts: readonly StepContextPart[]) {
  const pieces: (StepContextPart | number)[] = []
  for (const piece of parts) {
    const last = pieces.at(-1)
    if (!piece.withheld) pieces.push(piece)
    else if (typeof last === 'number') pieces[pieces.length - 1] = last + 1
    else pieces.push(1)
  }
  return pieces
}

/** There was something, and it has to be known: otherwise it would look as if the agent had not had it. */
function Withheld({ count }: { count: number }) {
  const readsAll = can(useSession(), 'work.read')
  return (
    <div className="my-3 grid grid-cols-[0.75rem_minmax(0,1fr)] gap-4">
      <div aria-hidden="true" className="border border-rule border-dashed" />
      <div>
        <p className="font-[560]">
          Aquí había {count === 1 ? 'algo' : `${count} cosas`} que no puedes abrir
        </p>
        <p className="text-sm text-soft">
          {readsAll
            ? `Se ${count === 1 ? 'borró' : 'borraron'} con la ficha de una persona.`
            : 'Solo lo abre quien puede ver el trabajo de ese departamento, o se borró con la ficha de una persona.'}
        </p>
      </div>
    </div>
  )
}

function Piece({ part }: Pick<StepContextPart, 'part'>) {
  const { what, blocks } = readPart(part)
  const isOutside = !part.trusted || blocks.some((block) => block.isOutside)
  const [only] = blocks
  const found = [...new Set(blocks.flatMap(({ title }) => title ?? []))]
  // Closed, it already says what came out of it: there may be several searches, one under the other.
  const named =
    part.kind === 'tool_result'
      ? found.length > 0
        ? found.join(', ')
        : only?.text.split('\n')[0]
      : part.title
  return (
    <details open={part.kind === 'task' || undefined} className="group">
      <summary className="flex cursor-pointer list-none gap-3 py-3 [&::-webkit-details-marker]:hidden">
        <span
          aria-hidden="true"
          className="mt-[calc((1lh-0.5rem)/2)] size-2 shrink-0 rotate-45 border-ink border-t-[1.5px] border-r-[1.5px] transition-transform duration-150 group-open:rotate-135"
        />
        <span className="min-w-0">
          <span className="block font-[560]">{what}</span>
          {named && <span className="wrap-break-word block text-sm text-soft">{named}</span>}
          {isOutside && <span className="block text-sm">Escrito fuera de la empresa</span>}
        </span>
      </summary>
      <div className="space-y-4 pb-5 pl-5">
        {isOutside ? (
          <Outside isSaid>
            <Blocks blocks={blocks} />
          </Outside>
        ) : (
          <Blocks blocks={blocks} />
        )}
      </div>
    </details>
  )
}

function Blocks({ blocks }: { blocks: readonly Block[] }) {
  return (
    <div className="space-y-4">
      {blocks.map(({ title, text, isMarkdown, documentId }, index) => (
        <div key={index}>
          {title && (
            <p className="wrap-break-word font-[560]">
              {documentId ? <DocumentLink documentId={documentId}>{title}</DocumentLink> : title}
            </p>
          )}
          {isMarkdown ? (
            <Markdown text={text} top={3} />
          ) : (
            <p className="wrap-break-word whitespace-pre-wrap">{text}</p>
          )}
        </div>
      ))}
    </div>
  )
}

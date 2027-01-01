import { Button } from '../ui/index.ts'
import { Why } from './Halts.tsx'
import { useHaltOf } from './useHalts.tsx'

/** Nothing moves in the whole office, and it is because somebody wants it so: it is said above everything. */
export function AllStopped() {
  const { own, mayStart, askToStart, failure, question } = useHaltOf({
    scope: { type: 'organization' },
    name: '',
  })
  if (!own?.length) return null
  return (
    <section
      aria-label="Agentes parados"
      className="border-line border-b bg-card px-4 py-3 lg:px-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div>
          <p className="font-[620]">Todos los agentes están parados.</p>
          <Why halts={own} mayStart={mayStart} />
        </div>
        {mayStart && (
          <Button isSmall onClick={askToStart}>
            Volver a ponerlos en marcha
          </Button>
        )}
      </div>
      {failure && <div className="mt-3">{failure}</div>}
      {question}
    </section>
  )
}

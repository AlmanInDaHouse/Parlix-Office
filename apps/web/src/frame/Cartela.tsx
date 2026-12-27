import { floorBounds, tilesToMeters } from '@office/contracts'
import type { PlanVersion } from '@office/contracts/api'
import { useQuery } from '@tanstack/react-query'
import { type ReactNode, useId, useState } from 'react'
import { read } from '../api/queries.ts'
import { day, size } from '../format.ts'
import { type LiveState, useLive } from '../live/store.ts'
import { cx, Icon } from '../ui/index.ts'
import { useSession } from './session.ts'

const CONNECTION: Record<LiveState['connection'], string> = {
  connecting: 'Conectando…',
  live: 'En directo',
  reconnecting: 'Sin conexión, reintentando…',
  closed: 'Sin acceso',
}

/**
 * The title block of a plan: what this is, how big, which version and whose. It floats in a corner of
 * the office; next to anything else it is a line at the foot, where it covers nothing. On a phone it
 * is folded under the name of the company.
 */
export function Cartela({ floats = false }: { floats?: boolean }) {
  const session = useSession()
  const connection = useLive((state) => state.connection)
  const plan = useQuery(read('getPlan'))
  const [isOpen, setOpen] = useState(false)
  const id = useId()
  const current = plan.data?.current

  return (
    <section
      aria-label="Datos de la planta"
      className={cx(
        'ruled lettering-label z-10 flex flex-col border-line text-sm [grid-area:block] max-lg:border-b',
        floats
          ? 'lg:m-6 lg:w-88 lg:self-end lg:justify-self-start lg:rounded-sheet lg:border lg:shadow-float lg:[grid-area:page]'
          : 'lg:flex-row lg:border-t',
      )}
    >
      {/* With big letters it does not fit in a line, and nothing of it can be left out. */}
      <div className="ruled flex flex-wrap lg:order-last">
        <p
          role="status"
          data-connection={connection}
          className={cx('flex flex-1 items-center px-4 py-2', !floats && 'lg:flex-none')}
        >
          <Swatch isPlain={connection === 'live'} />
          {CONNECTION[connection]}
        </p>
        {session.models === 'simulated' && (
          <p className={cx('flex flex-1 items-center px-4 py-2', !floats && 'lg:flex-none')}>
            <Swatch />
            <span>
              Modelo simulado
              <span className={floats ? 'max-lg:hidden' : 'max-xl:hidden'}>
                : respuestas de prueba
              </span>
            </span>
          </p>
        )}
        <button
          type="button"
          // Not only «Planta»: right under it, that is how the office is seen from above.
          aria-label="Datos de la planta"
          aria-expanded={isOpen}
          aria-controls={id}
          className="-outline-offset-2 flex min-h-control items-center gap-1 pr-3 pl-4 lg:hidden"
          onClick={() => setOpen(!isOpen)}
        >
          Datos
          <Icon name="down" className={cx('size-4', isOpen && 'rotate-180')} />
        </button>
      </div>
      <dl
        id={id}
        className={cx(
          'ruled grid grid-cols-[auto_minmax(0,1fr)]',
          !isOpen && 'max-lg:hidden',
          !floats && 'lg:flex lg:flex-1',
        )}
      >
        <Fact name="Empresa" className={cx('col-span-full text-soft', !floats && 'lg:hidden')}>
          {session.organization.name}
        </Fact>
        {current && <PlanFacts {...current} />}
        {current === null && (
          <Fact name="Planta" className="lettering-title col-span-full flex-1 text-base">
            Sin planta todavía
          </Fact>
        )}
        {session.models === 'simulated' && (
          // On a phone it does not fit above, next to the rest.
          <Fact name="Modelo simulado" className="col-span-full lg:hidden">
            Las respuestas son de prueba, no de una IA
          </Fact>
        )}
      </dl>
    </section>
  )
}

function PlanFacts({ plan, info }: PlanVersion) {
  const [floor] = plan.floors
  const bounds = floor && floorBounds(floor)
  return (
    <>
      <Fact name="Oficina" className="lettering-title col-span-full text-base">
        {plan.name}
      </Fact>
      <Fact name="Planta">{floor?.name}</Fact>
      <Fact name="Medidas" className="tabular-nums">
        {bounds &&
          size(tilesToMeters(bounds.maxX - bounds.minX), tilesToMeters(bounds.maxZ - bounds.minZ))}
      </Fact>
      <Fact name="Versión" className="tabular-nums">
        Versión {info.version}, {day(info.savedAt)}
      </Fact>
      <Fact name="Autor" className="flex-1">
        Guardada por {info.savedBy.label}
      </Fact>
    </>
  )
}

/** In a title block the place says what each thing is. Whoever cannot see it is told. */
function Fact({
  name,
  className,
  children,
}: {
  name: string
  className?: string
  children: ReactNode
}) {
  return (
    <div className={cx('flex items-center px-4 py-2', className)}>
      <dt className="sr-only">{name}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  )
}

/** As in the key of a plan: what is as it should be is plain, and what is not is hatched. */
function Swatch({ isPlain = false }: { isPlain?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        'mr-2 size-3 shrink-0 border forced-color-adjust-none',
        isPlain ? 'border-mat bg-mat' : 'hatch border-rule',
      )}
    />
  )
}

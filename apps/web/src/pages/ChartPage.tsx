import type { AgentLive, OfficeSnapshot, PersonCard } from '@office/contracts/api'
import type { ReactNode } from 'react'
import { type Thing, writeThing } from '../address.ts'
import { PageTitle } from '../frame/PageTitle.tsx'
import { useSession } from '../frame/session.ts'
import { AgentName, Mark, SeeInOffice, ThingLink } from '../inspector/parts.tsx'
import { useInspector } from '../inspector/useInspector.tsx'
import { useOffice } from '../inspector/useOffice.ts'
import { Loading, Pending, useOpenInSight, WithPanel } from '../ui/index.ts'
import { AgentMark } from '../waiting/AgentMark.tsx'

/**
 * Who hangs from whom. They are lists inside lists and not a `role="tree"`: nothing in it folds, so the
 * arrows would have nothing to do, and whoever uses a screen reader would lose what they already know,
 * which is going from heading to heading and from link to link.
 */
export default function ChartPage() {
  const { snapshot } = useOffice()
  const { panel, gone, found, desk } = useInspector({ foot: SeeInOffice })
  const shown = found ?? desk
  return (
    <WithPanel panel={panel} covers>
      <div className="h-full space-y-6 overflow-y-auto bg-card p-6 lg:p-10">
        <PageTitle>Organigrama</PageTitle>
        {gone}
        {snapshot ? (
          <Company office={snapshot} current={shown && writeThing(shown.thing)} />
        ) : (
          <Loading>Buscando a quién hay…</Loading>
        )}
        <Pending phase={2}>Quién lleva cada departamento.</Pending>
      </div>
    </WithPanel>
  )
}

interface Branch {
  id: string | null
  name: string
  color: string | null
}

function Company({
  office: { departments, agents, people },
  current,
}: {
  office: OfficeSnapshot
  /** What is open next to it. */
  current: string | null
}) {
  const { organization } = useSession()
  const list = useOpenInSight<HTMLUListElement>(current)
  const branches: Branch[] = departments.map(({ departmentId: id, name, color }) => ({
    id,
    name,
    color,
  }))
  // The one that hands out the work hangs from the company, over everybody else.
  const workers = agents.filter(({ orchestrator }) => !orchestrator)
  if ([...workers, ...people].some(({ departmentId }) => departmentId === null))
    branches.push({ id: null, name: 'Sin departamento', color: null })
  const isIn =
    ({ id }: Branch) =>
    ({ departmentId }: { departmentId: string | null }) =>
      departmentId === id
  const agentEntry = (agent: AgentLive) => (
    <Entry key={agent.agentId} thing={{ type: 'agent', id: agent.agentId }} current={current}>
      <AgentName agent={agent} />
      <AgentMark agent={agent} className="ml-5 text-sm" />
    </Entry>
  )

  return (
    <ul ref={list}>
      <li>
        <div className="border-ink border-l-[1.5px] pb-8 pl-4">
          <h2 className="lettering-title text-lg">{organization.name}</h2>
          <ul>{agents.filter(({ orchestrator }) => orchestrator).map(agentEntry)}</ul>
        </div>
        {branches.length > 0 ? (
          // Each row of branches hangs from its own line, and all the lines from the one of the company.
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(16rem,100%),1fr))]">
            {branches.map((branch) => (
              <Department key={branch.id} {...branch}>
                <Group title="Personas" none="Nadie todavía.">
                  {people.filter(isIn(branch)).map((person) => (
                    <PersonEntry key={person.personId} person={person} current={current} />
                  ))}
                </Group>
                <Group title="Agentes" none="Ninguno todavía.">
                  {workers.filter(isIn(branch)).map(agentEntry)}
                </Group>
              </Department>
            ))}
          </ul>
        ) : (
          <p className="text-soft">Todavía no hay departamentos.</p>
        )}
      </li>
    </ul>
  )
}

function Department({ name, color, children }: Omit<Branch, 'id'> & { children: ReactNode }) {
  return (
    <li className="space-y-4 border-ink border-t-[1.5px] border-l-[1.5px] pt-3 pr-4 pb-10 pl-4">
      <h3 className="lettering-title flex gap-2 text-base">
        {color && <Mark color={color} className="mt-2 h-1.5 w-3" />}
        {name}
      </h3>
      {children}
    </li>
  )
}

function Group({ title, none, children }: { title: string; none: string; children: ReactNode[] }) {
  return (
    <div>
      <h4 className="lettering-label text-sm text-soft">{title}</h4>
      {children.length > 0 ? <ul>{children}</ul> : <p className="py-1">{none}</p>}
    </div>
  )
}

/** Somebody in the chart, marked while they are what is open next to it. */
function Entry({
  thing,
  current,
  children,
}: {
  thing: Thing
  current: string | null
  children: ReactNode
}) {
  return (
    <li
      aria-current={writeThing(thing) === current ? 'true' : undefined}
      className="-ml-3 relative scroll-my-6 py-1 pr-2 pl-3 transition-colors duration-150 hover:bg-board aria-current:bg-chosen aria-current:shadow-[inset_3px_0_0_var(--color-mat)]"
    >
      {children}
    </li>
  )
}

function PersonEntry({ person, current }: { person: PersonCard; current: string | null }) {
  const thing: Thing = { type: 'person', id: person.personId }
  return (
    <Entry thing={thing} current={current}>
      <ThingLink thing={thing} fills>
        {person.name}
      </ThingLink>
      {person.jobTitle && <span className="block text-sm text-soft">{person.jobTitle}</span>}
    </Entry>
  )
}

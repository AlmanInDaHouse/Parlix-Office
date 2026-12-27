import type { AgentLive, OfficeSnapshot, PersonCard } from '@office/contracts/api'
import type { ReactNode } from 'react'
import { PageTitle } from '../frame/PageTitle.tsx'
import { useSession } from '../frame/session.ts'
import { AgentName, byName, Mark, SeeInOffice, ThingLink } from '../inspector/parts.tsx'
import { useInspector } from '../inspector/useInspector.tsx'
import { useLive } from '../live/store.ts'
import { AgentStatus, Loading, Pending, WithPanel } from '../ui/index.ts'

/**
 * Who hangs from whom. They are lists inside lists and not a `role="tree"`: nothing in it folds, so the
 * arrows would have nothing to do, and whoever uses a screen reader would lose what they already know,
 * which is going from heading to heading and from link to link.
 */
export default function ChartPage() {
  const snapshot = useLive((state) => state.snapshot)
  const { panel, gone } = useInspector({ foot: SeeInOffice })
  return (
    <WithPanel panel={panel} covers>
      <div className="h-full space-y-6 overflow-y-auto bg-card p-6 lg:p-10">
        <PageTitle>Organigrama</PageTitle>
        {gone}
        {snapshot ? <Company {...snapshot} /> : <Loading>Buscando a quién hay…</Loading>}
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

function Company({ departments, agents, people }: OfficeSnapshot) {
  const { organization } = useSession()
  const branches: Branch[] = departments
    .map(({ departmentId: id, name, color }) => ({ id, name, color }))
    .sort((a, b) => byName(a.name, b.name))
  const alone = { id: null, name: 'Sin departamento', color: null }
  // The one that hands out the work hangs from the company, over everybody else.
  const workers = agents.filter(({ orchestrator }) => !orchestrator)
  if ([...workers, ...people].some(({ departmentId }) => departmentId === null))
    branches.push(alone)
  const isIn =
    ({ id }: Branch) =>
    ({ departmentId }: { departmentId: string | null }) =>
      departmentId === id

  return (
    <ul>
      <li>
        <div className="border-ink border-l-[1.5px] pb-8 pl-4">
          <h2 className="lettering-title text-lg">{organization.name}</h2>
          {agents
            .filter(({ orchestrator }) => orchestrator)
            .map((agent) => (
              <AgentLine key={agent.agentId} agent={agent} />
            ))}
        </div>
        {branches.length > 0 ? (
          // Each row of branches hangs from its own line, and all the lines from the one of the company.
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(16rem,100%),1fr))]">
            {branches.map((branch) => (
              <Department
                key={branch.id}
                branch={branch}
                people={people.filter(isIn(branch)).sort((a, b) => byName(a.name, b.name))}
                agents={workers.filter(isIn(branch))}
              />
            ))}
          </ul>
        ) : (
          <p className="text-soft">Todavía no hay departamentos.</p>
        )}
      </li>
    </ul>
  )
}

function Department({
  branch: { name, color },
  people,
  agents,
}: {
  branch: Branch
  people: PersonCard[]
  agents: AgentLive[]
}) {
  return (
    <li className="space-y-4 border-ink border-t-[1.5px] border-l-[1.5px] pt-3 pr-6 pb-10 pl-4">
      <h3 className="lettering-title flex gap-2 text-base">
        {color && <Mark color={color} className="mt-2 h-1.5 w-3" />}
        {name}
      </h3>
      <Group title="Personas" none="Nadie todavía.">
        {people.map(({ personId, name, jobTitle }) => (
          <li key={personId} className="relative py-1">
            <ThingLink thing={{ type: 'person', id: personId }} fills>
              {name}
            </ThingLink>
            {jobTitle && <span className="block text-sm text-soft">{jobTitle}</span>}
          </li>
        ))}
      </Group>
      <Group title="Agentes" none="Ninguno todavía.">
        {agents.map((agent) => (
          <li key={agent.agentId}>
            <AgentLine agent={agent} />
          </li>
        ))}
      </Group>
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

function AgentLine({ agent }: { agent: AgentLive }) {
  return (
    <div className="relative py-1">
      <AgentName agent={agent} />
      <AgentStatus agent={agent} className="text-sm" />
    </div>
  )
}

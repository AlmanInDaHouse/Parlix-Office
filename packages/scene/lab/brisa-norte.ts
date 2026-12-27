import type { AgentLive, DepartmentCard, PersonCard } from '@office/contracts/api'
import { brisaNorte } from '@office/testkit'
import type { OfficeSceneProps } from '../src/index.ts'
import { furnish } from './furnish.ts'

const SINCE = '2026-12-27T09:00:00.000Z'

const people: PersonCard[] = brisaNorte.people.map((person) => ({
  personId: person.id,
  name: person.name,
  jobTitle: person.jobTitle,
  departmentId: person.departmentId,
  avatar: person.avatar,
}))
const departments: DepartmentCard[] = brisaNorte.departments.map(({ id, name, color }) => ({
  departmentId: id,
  name,
  color,
}))
const agents: AgentLive[] = brisaNorte.agents.map((agent) => ({
  agentId: agent.id,
  name: agent.name,
  departmentId: agent.departmentId,
  orchestrator: agent.orchestrator,
  color: agent.color,
  state: 'idle',
  place: { kind: 'desk' },
  slow: false,
  halted: false,
  detail: null,
  taskId: null,
  deadlineAt: null,
  since: SINCE,
}))

export const brisaNorteScene: Pick<OfficeSceneProps, 'plan' | 'agents' | 'people' | 'departments'> =
  { plan: furnish(brisaNorte.plan), agents, people, departments }

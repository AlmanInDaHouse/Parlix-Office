import type { OfficePlan } from '@office/contracts'
import type { AgentLive, DepartmentCard, DeviceCard, PersonCard } from '@office/contracts/api'
import { brisaNorte, brisaNorteDevices } from '@office/testkit'
import type { LabScene } from './scene.ts'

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

const devices: DeviceCard[] = brisaNorteDevices.map(({ id, name, kind }) => ({
  deviceId: id,
  name,
  kind,
}))

/** Each device of the inventory, in the object of the plan that stands for it. */
const plan: OfficePlan = {
  ...brisaNorte.plan,
  floors: brisaNorte.plan.floors.map((floor) => ({
    ...floor,
    objects: floor.objects.map((object) => {
      const device = brisaNorteDevices.find(({ objectId }) => objectId === object.id)
      return device ? { ...object, ref: { type: 'device', id: device.id } } : object
    }),
  })),
}

export const brisaNorteScene: LabScene = { plan, agents, people, departments, devices }

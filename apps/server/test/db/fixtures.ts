import { randomUUID } from 'node:crypto'
import { DEFAULT_AVATAR } from '@office/contracts'
import type { OrgTx } from '../../src/db/index.ts'
import { recordEvent } from '../../src/events/index.ts'
import { agent, agentState } from '../../src/modules/agents/tables.ts'
import { writeAudit } from '../../src/modules/audit/index.ts'
import { floorPlan, placement } from '../../src/modules/office/tables.ts'
import { department } from '../../src/modules/org/tables.ts'
import { person, personResponsibility, responsibility } from '../../src/modules/people/tables.ts'

const system = { type: 'system' as const, id: null, label: 'Prueba' }

/**
 * Leaves at least one row in every business table. The isolation test fails if a table is empty, so
 * whoever adds a table has to add its row here, and with it the table gets attacked like the rest.
 */
export async function fillEveryTable(tx: OrgTx) {
  const [departmentId, personId, responsibilityId, agentId] = [
    randomUUID(),
    randomUUID(),
    randomUUID(),
    randomUUID(),
  ]
  await tx.insert(department).values({ id: departmentId, name: 'Ventas', color: '#aa5533' })
  await tx
    .insert(person)
    .values({ id: personId, name: 'Laura', departmentId, avatar: DEFAULT_AVATAR })
  await tx.insert(responsibility).values({ id: responsibilityId, name: 'Cierre', departmentId })
  await tx.insert(personResponsibility).values({ personId, responsibilityId })
  await tx.insert(agent).values({ id: agentId, name: 'Agente', departmentId, color: '#aa5533' })
  await tx.insert(agentState).values({ agentId })
  await tx.insert(floorPlan).values({
    version: 1,
    savedBy: system,
    plan: {
      schema: 'office-plan/1',
      tileMeters: 0.5,
      name: 'Prueba',
      floors: [
        { id: 'f', name: 'P', level: 0, heightMeters: 2.7, rooms: [], walls: [], objects: [] },
      ],
    },
  })
  await tx.insert(placement).values({
    subjectType: 'agent',
    subjectId: agentId,
    planVersion: 1,
    floorId: 'f',
    objectId: 'o',
  })
  await recordEvent(tx, {
    type: 'budget.stopped',
    actor: system,
    target: { type: 'agent', id: agentId },
    taskId: null,
    data: { scope: 'task', limitUsd: 1, spentUsd: 1 },
  })
  await writeAudit(tx, {
    actor: system,
    action: 'test.filled',
    subject: { type: 'test', id: null, label: 'Prueba' },
  })
  return { departmentId, personId, responsibilityId, agentId }
}

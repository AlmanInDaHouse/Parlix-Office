import { randomUUID } from 'node:crypto'
import { DEFAULT_AVATAR } from '@office/contracts'
import type { Role } from '@office/contracts/api'
import { invitation, member, organization, user } from '../../src/accounts/tables.ts'
import type { Accounts } from '../../src/db/accounts.ts'
import type { Database, OrgTx } from '../../src/db/index.ts'
import { recordEvent } from '../../src/events/index.ts'
import { startFlow } from '../../src/flows/index.ts'
import { flowStep } from '../../src/flows/tables.ts'
import {
  agent,
  agentGrant,
  agentState,
  halt,
  policy,
  stepContext,
  stepContextPart,
  usage,
} from '../../src/modules/agents/tables.ts'
import { writeAudit } from '../../src/modules/audit/index.ts'
import {
  mailbox,
  mailMessage,
  mailThread,
  mailThreadDepartment,
  mailWaiting,
} from '../../src/modules/comms/tables.ts'
import { document, documentPassage } from '../../src/modules/knowledge/tables.ts'
import { floorPlan, placement } from '../../src/modules/office/tables.ts'
import { department, departmentManager, invitationScope } from '../../src/modules/org/tables.ts'
import {
  person,
  personLookup,
  personResponsibility,
  responsibility,
} from '../../src/modules/people/tables.ts'
import { question, taskDepartment, taskRound } from '../../src/modules/work/tables.ts'
import { enqueueOutgoing } from '../../src/outbox/index.ts'
import { addAction } from './actions.ts'
import { addStep, addTask } from './work.ts'

const system = { type: 'system' as const, id: null, label: 'Prueba' }

/** A company with an account inside, who runs a department and has invited someone. */
export async function fillAccounts(
  { accounts, database }: { accounts: Accounts; database: Database },
  orgId: string,
  role: Role = 'manager',
) {
  const [userId, departmentId, invitationId] = [randomUUID(), randomUUID(), randomUUID()]
  await accounts.withOrg(orgId, async (tx) => {
    await tx.insert(organization).values({ id: orgId, name: orgId, slug: orgId })
    await tx.insert(user).values({
      id: userId,
      name: `Cuenta ${userId}`,
      email: `${userId}@prueba.example`,
      emailVerified: true,
    })
    await tx.insert(member).values({ organizationId: orgId, userId, role })
  })
  await database.withOrg(orgId, (tx) =>
    tx.insert(department).values({ id: departmentId, name: 'Cuentas', color: '#335577' }),
  )
  await accounts.withOrg(orgId, async (tx) => {
    await tx.insert(departmentManager).values({ departmentId, userId })
    await tx.insert(invitation).values({
      id: invitationId,
      organizationId: orgId,
      email: `${invitationId}@prueba.example`,
      role: 'manager',
      inviterId: userId,
      expiresAt: new Date(Date.now() + 86_400_000),
    })
    await tx.insert(invitationScope).values({ invitationId, departmentId })
  })
  return { userId, departmentId, invitationId }
}

/**
 * Leaves at least one row in every business table. The isolation test fails if a table is empty, so
 * whoever adds a table has to add its row here, and with it the table gets attacked like the rest.
 * The two that only the accounts can write are filled by `fillAccounts`.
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
  await tx
    .insert(personLookup)
    .values({ personId, agentId, agentName: 'Agente', foundBy: 'responsibility' })
  await tx.insert(agentGrant).values({ agentId, tool: 'documents.search' })
  await tx.insert(policy).values({ departmentId, forbiddenTools: ['mail.reply'] })
  await tx
    .insert(halt)
    .values({ departmentId, level: 'organization', haltedBy: system, reason: 'Prueba' })
  const taskId = await addTask(tx, { status: 'waiting_person' })
  await tx.insert(taskDepartment).values({ taskId, departmentId })
  const stepId = await addStep(tx, { taskId, kind: 'plan', agentId })
  await tx.insert(taskRound).values({ stepId, number: 1, said: [], calls: [], results: [] })
  const questionId = randomUUID()
  await tx
    .insert(question)
    .values({ id: questionId, taskId, stepId, agentId, about: 'information', text: 'Prueba' })
  const approvalId = await addAction(tx, { taskId, stepId, agentId, departmentId })
  const stuckTaskId = await addTask(tx, { status: 'stuck' })
  await addStep(tx, { taskId: stuckTaskId, kind: 'plan', agentId, stopped: 'stuck' })
  await tx.insert(usage).values({
    agentId,
    departmentId,
    taskId,
    budgetTaskId: taskId,
    stepId,
    model: 'prueba',
    usd: 0.01,
    settled: true,
    at: new Date(),
  })
  await tx
    .insert(stepContext)
    .values({ stepId, agentId, agentName: 'Agente', model: 'prueba', tools: [] })
  await tx.insert(stepContextPart).values({
    stepId,
    position: 0,
    part: { kind: 'task', title: 'Prueba', text: 'Prueba', trusted: true, sourceId: taskId },
    dataUsed: [],
  })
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
  const documentId = randomUUID()
  await tx.insert(document).values({
    id: documentId,
    departmentId,
    kind: 'reference',
    title: 'Prueba',
    format: 'text/plain',
    sensitivity: 'internal',
    trusted: true,
    fileId: randomUUID(),
    characters: 6,
    titleSearch: "'prueb':1A",
    createdBy: system,
  })
  await tx.insert(documentPassage).values({
    documentId,
    position: 0,
    part: 1,
    context: '',
    text: 'Prueba',
    search: "'prueb':1",
  })
  await recordEvent(tx, {
    type: 'budget.stopped',
    actor: system,
    target: { type: 'agent', id: agentId },
    taskId: null,
    data: { scope: 'task', limitUsd: 1, spentUsd: 1 },
  })
  await writeAudit(tx, {
    topic: 'work',
    actor: system,
    action: 'test.filled',
    text: 'ha llenado la empresa',
    details: [],
    subject: { type: 'test', id: null, label: 'Prueba' },
  })
  const outboxId = randomUUID()
  await enqueueOutgoing(
    tx,
    'prueba',
    {
      kind: 'mail',
      to: 'nadie@prueba.example',
      subject: 'Prueba',
      text: 'Prueba',
      html: '<p>Prueba</p>',
    },
    { id: outboxId },
  )
  await tx.insert(mailWaiting).values({ outboxId, why: 'failed' })
  const threadId = randomUUID()
  const clientEmail = `${threadId}@cliente.example`
  await tx
    .insert(mailbox)
    .values({ address: `${randomUUID()}@prueba.example`, agentId, departmentId })
  await tx.insert(mailThread).values({ id: threadId, clientEmail, subject: 'Prueba' })
  await tx.insert(mailThreadDepartment).values({ threadId, departmentId })
  await tx.insert(mailMessage).values({
    threadId,
    direction: 'in',
    messageId: clientEmail,
    subject: 'Prueba',
    text: 'Prueba',
    fromEmail: clientEmail,
    unanswered: 'Es una prueba.',
  })
  const flowId = randomUUID()
  await startFlow(tx, { name: 'test.filled' }, flowId)
  await tx
    .insert(flowStep)
    .values({ flow: 'test.filled', flowId, number: 1, name: 'Prueba', result: 'dado' })
  return {
    departmentId,
    personId,
    responsibilityId,
    agentId,
    taskId,
    stepId,
    questionId,
    approvalId,
    stuckTaskId,
  }
}

import { randomUUID } from 'node:crypto'
import { DEFAULT_AVATAR, type OfficePlan, type PlanSubject } from '@office/contracts'
import {
  DOCUMENT_ORIGINAL_PATH,
  type EndpointName,
  EVENT_STREAM_PATH,
  endpoints,
  inOrganization,
  ORGANIZATION_HEADER,
  streamRoutes,
} from '@office/contracts/api'
import { eq } from 'drizzle-orm'
import type pg from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { member as membership } from '../../src/accounts/tables.ts'
import type { OrgTx } from '../../src/db/index.ts'
import { setAgentState } from '../../src/modules/agents/index.ts'
import { agentGrant } from '../../src/modules/agents/tables.ts'
import { tellWaiting } from '../../src/modules/comms/index.ts'
import {
  mailbox,
  mailMessage,
  mailThread,
  mailThreadDepartment,
} from '../../src/modules/comms/tables.ts'
import { floorPlan } from '../../src/modules/office/tables.ts'
import { person } from '../../src/modules/people/tables.ts'
import { mailFacts } from '../../src/modules/work/index.ts'
import { enqueueOutgoing } from '../../src/outbox/index.ts'
import { outbox } from '../../src/outbox/tables.ts'
import { addAction } from './actions.ts'
import { addSpending } from './agents.ts'
import {
  accountMails,
  type Browser,
  createRecord,
  listen,
  openTestApp,
  PASSWORD,
  type Result,
  type TestApp,
  tokenIn,
} from './app.ts'
import { fillEveryTable } from './fixtures.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

// Whoever owns one company goes after another. Each route that exists is asked for what is not theirs,
// with the ids of the other company in every place that takes one. An owner, because no permission is
// in their way: what stops them can only be that the other company is not theirs.

let test: TestDatabase
let app: TestApp
let admin: pg.Client
let mine: Company
let theirs: Company
/** Mine, for somebody who owns the other one as well and is now working in this one. */
let mineForBoth: Company
beforeAll(async () => {
  test = await createTestDatabase()
  app = await openTestApp(test)
  admin = await test.connect('admin')
  mine = await fullCompany('granito', 2)
  theirs = await fullCompany('zafiro', 40)
  const both = await app.signedIn({ name: 'granito de las dos' })
  await test.accounts.db.insert(membership).values(
    [mine, theirs].map(({ orgId }) => ({
      organizationId: orgId,
      userId: both.userId,
      role: 'owner' as const,
    })),
  )
  // With a record in each: hers is the one of the company that she says she is in.
  for (const { orgId, word, departmentId } of [mine, theirs]) {
    const record = { name: `${word} de las dos`, departmentId, avatar: DEFAULT_AVATAR }
    await test.database.withOrg(orgId, (tx) =>
      tx.insert(person).values({ ...record, userId: both.userId }),
    )
  }
  mineForBoth = through(both.browser, mine)
})
afterAll(async () => {
  await app?.close()
  await test?.destroy()
})

type Company = Awaited<ReturnType<typeof fullCompany>>

/** Something of everything, with its own word in what can be read. */
async function fullCompany(word: string, version: number) {
  const owner = await app.signedIn({ name: `${word} dueña` })
  const created = await owner.browser.call('createOrganization', {
    body: { name: `${word} empresa` },
  })
  const orgId = created.data.organization?.id ?? ''
  const ids = await test.database.withOrg(orgId, fillEveryTable)
  const { departmentId, agentId } = ids
  const member = await app.signedIn({
    name: `${word} cuenta`,
    orgId,
    role: 'manager',
    manages: [departmentId],
    worksIn: departmentId,
  })
  const guest = await app.signedIn({ name: `${word} invitada` })
  const recordId = await createRecord(test, orgId, `${word} ficha`)
  const invite = async (email: string) => {
    const { data } = await owner.browser.call('createInvitation', {
      body: { email, role: 'manager', managedDepartmentIds: [departmentId], personId: null },
    })
    return data.id
  }
  const { data: uploaded } = await owner.browser.call('uploadDocument', {
    body: paper(word, departmentId),
  })
  // The one in the fixtures has work in its hands, and this one can also be deleted.
  const { data: idle } = await owner.browser.call('createAgent', {
    body: assistant(word, departmentId),
  })
  await owner.browser.call('haltAgents', { body: stopOf('agent', idle.id, word) })
  await owner.browser.call('createResponsibility', {
    body: { name: `${word} tarea`, description: null, departmentId },
  })
  // The others have people inside, and one like that is not deleted.
  const { data: empty } = await owner.browser.call('createDepartment', {
    body: { name: `${word} vacío`, color: '#112233', description: null },
  })
  const plan = planOf(word, departmentId)
  // The one in the fixtures is changed, and this one is approved.
  const proposalId = await test.database.withOrg(orgId, async (tx) => {
    const { taskId, stepId } = ids
    await tx.insert(agentGrant).values({ agentId, tool: 'mail.reply' }).onConflictDoNothing()
    return addAction(tx, { taskId, stepId, agentId, departmentId, agentName: `${word} agente` })
  })
  const mail = await test.database.withOrg(orgId, (tx) => fillMail(tx, word, departmentId))
  await test.database.withOrg(orgId, async (tx) => {
    const actor = { type: 'user' as const, id: owner.userId, label: owner.name }
    await tx.insert(floorPlan).values({ version, plan, note: word, savedBy: actor })
    await setAgentState(tx, { agentId, state: 'working', actor, detail: `${word} detalle` })
    await addSpending(tx, { agentId, departmentId, model: `${word} modelo`, usd: 0.01 })
  })
  return {
    word,
    orgId,
    ...ids,
    owner,
    member,
    guest,
    recordId,
    invitationId: await invite(`${word}@prueba.example`),
    guestInvitationId: await invite(guest.email),
    documentId: uploaded.id,
    idleAgentId: idle.id,
    emptyDepartmentId: empty.id,
    proposalId,
    ...mail,
    plan,
    version,
  }
}

/** A client who has written, and a mail that could not leave. */
async function fillMail(tx: OrgTx, word: string, departmentId: string) {
  const [threadId, outgoingId] = [randomUUID(), randomUUID()]
  const clientEmail = `${word}@cliente.example`
  await tx.update(mailbox).set({ address: `${word}-clientes@prueba.example` })
  await tx.insert(mailThread).values({ id: threadId, clientEmail, subject: `${word} asunto` })
  await tx.insert(mailThreadDepartment).values({ threadId, departmentId })
  await tx.insert(mailMessage).values({
    threadId,
    direction: 'in',
    messageId: clientEmail,
    subject: `${word} asunto`,
    text: `${word} texto`,
    fromEmail: clientEmail,
    unanswered: 'Es una prueba.',
  })
  const message = { kind: 'mail' as const, to: clientEmail, subject: word, text: word, html: word }
  await enqueueOutgoing(tx, `de ${word}`, message, { id: outgoingId })
  await tx
    .update(outbox)
    .set({ status: 'failed', detail: `${word} motivo` })
    .where(eq(outbox.id, outgoingId))
  // So that there is an event that says which one it is.
  await tellWaiting(tx, mailFacts)
  return { threadId, outgoingId }
}

/** What a company would ask for, asked for from this browser, which says it works in that company. */
function through(browser: Browser, company: Company): Company {
  const page = browser.anotherWindow()
  page.company = company.orgId
  const from = <T extends { browser: Browser }>(account: T): T => ({ ...account, browser: page })
  return { ...company, owner: from(company.owner), member: from(company.member) }
}

const planOf = (word: string, departmentId: string): OfficePlan => ({
  schema: 'office-plan/1',
  tileMeters: 0.5,
  name: `${word} planta`,
  floors: [
    {
      id: 'baja',
      name: 'Planta baja',
      level: 0,
      heightMeters: 3,
      rooms: [
        {
          source: 'manual',
          id: 'sala',
          name: 'Sala',
          kind: 'department',
          departmentId,
          rects: [{ x: 0, z: 0, w: 10, d: 10 }],
          floor: 'oak',
        },
      ],
      walls: [],
      objects: [],
    },
  ],
})
function planWith(plan: OfficePlan, change: { ref?: PlanSubject; departmentId?: string }) {
  const copy = structuredClone(plan)
  for (const { rooms, objects } of copy.floors) {
    for (const room of rooms) room.departmentId = change.departmentId ?? room.departmentId
    if (!change.ref) continue
    objects.push({
      source: 'manual',
      id: 'mesa',
      piece: 'desk.straight-160',
      position: { x: 2, z: 2 },
      rotation: 0,
      elevationMeters: 0,
      color: null,
      roomId: 'sala',
      ref: change.ref,
    })
  }
  return copy
}

type Attack = (mine: Company, theirs: Company) => Promise<Result[]>
type Attacks = Partial<Record<EndpointName, Attack>>

const CHAT = 'POST /api/agents/:agentId/chat'
const ORIGINAL = 'GET /api/documents/:documentId/original'
const VIDEO = 'PUT /api/scans/:scanId/video'
const REAL_VIEW = 'GET /api/scans/:scanId/real-view'
/**
 * What packages/contracts describes and nobody has built yet, by the spec that brings it. As soon as
 * one of these answers, this file fails: whoever has built it takes it out of here and writes how to
 * attack it. The attacks on the routes of 103 are already written.
 */
const PENDING = {
  '204': ['getChat', 'clearChat', CHAT],

  '303': ['listHandoffs', 'getHandoff', 'resolveHandoff'],
  '304': ['getReplayStart', 'getTransparencySheet'],
  '501': ['listScans', 'getScan', 'createScan', 'retryScan', 'acceptScan', 'deleteScan', VIDEO],
  '503': ['listRealViews', 'alignRealView', REAL_VIEW],
  '601': [
    'listDevices',
    'getDevice',
    'createDevice',
    'updateDevice',
    'deleteDevice',
    'writeInventory',
    'importDevices',
    'importBom',
    'getBom',
    'deleteBom',
  ],
} satisfies Record<string, (EndpointName | typeof CHAT | typeof VIDEO | typeof REAL_VIEW)[]>
const pending = Object.entries(PENDING).flatMap(([spec, names]) =>
  names.map((name) => ({ name: name as string, spec })),
)
const isBuilt = (name: string) => !pending.some((route) => route.name === name)

let many = 0
/** Each time another one: two departments, or two responsibilities, cannot be called the same. */
const department = ({ word }: Company) => ({
  name: `${word} departamento ${++many}`,
  color: '#112233',
  description: null,
})
const duty = ({ word }: Company) => ({ name: `${word} tarea ${++many}`, description: null })
const record = {
  name: 'granito nueva',
  jobTitle: null,
  departmentId: null,
  responsibilityIds: [],
  schedule: null,
  channel: null,
  avatar: DEFAULT_AVATAR,
}

/** With an old date a change would be refused for being old, and not for being somebody else's. */
const changedAt = async ({ owner, personId }: Company) => {
  const { data } = await owner.browser.call('getPerson', { params: { personId } })
  return data.updatedAt ?? new Date().toISOString()
}

const paper = (word: string, departmentId: string | null) => ({
  title: `${word} documento`,
  departmentId,
  sensitivity: 'internal' as const,
  trusted: true,
  fileName: 'documento.txt',
  format: 'text/plain' as const,
  contentBase64: Buffer.from(`${word} por dentro`).toString('base64'),
})

/** After what it does: with the word in front it would be called like one of its people. */
const assistant = (word: string, departmentId: string) => ({
  name: `Ayudante de ${word}`,
  departmentId,
  color: '#112233',
  instructions: `Ayudas a ${word}.`,
  tools: ['documents.search' as const],
  autonomy: null,
  perTaskUsd: null,
  perDayUsd: null,
})
/** What the ones in the fixtures have for a fingerprint. */
const SEEN = '0'.repeat(64)
const stopOf = (type: 'agent' | 'department', id: string, word: string) => ({
  scope: { type, id },
  halted: true,
  reason: `${word} motivo`,
})
const nothingOfItsOwn = {
  autonomy: null,
  ceiling: null,
  perTaskUsd: null,
  perDayUsd: null,
  forbiddenTools: [],
}

/** They name nobody. The first answer of each one has to bring what is ours, and none what is theirs. */
const plain = {
  getSession: async ({ owner }) => [await owner.browser.call('getSession')],
  createOrganization: async ({ guest, word }) => [
    await guest.browser.call('createOrganization', { body: { name: `${word} otra` } }),
  ],
  getPlan: async ({ owner }) => [await owner.browser.call('getPlan')],
  listPlanVersions: async ({ owner }) => [await owner.browser.call('listPlanVersions')],
  getSnapshot: async ({ owner }) => [await owner.browser.call('getSnapshot')],
  listEvents: async ({ owner }) => [
    await owner.browser.call('listEvents', { query: { after: 0, limit: 500 } }),
  ],
  listMembers: async ({ owner }) => [await owner.browser.call('listMembers')],
  listInvitations: async ({ owner }) => [await owner.browser.call('listInvitations')],
  listDepartments: async ({ owner }) => [await owner.browser.call('listDepartments')],
  createDepartment: async (us) => [
    await us.owner.browser.call('createDepartment', { body: department(us) }),
  ],
  listResponsibilities: async ({ owner }) => [await owner.browser.call('listResponsibilities')],
  listPeople: async ({ owner }) => [await owner.browser.call('listPeople')],
  getMyRecord: async ({ member }) => [await member.browser.call('getMyRecord')],
  listAudit: async ({ owner: { browser } }, { owner, agentId, departmentId }) => [
    await browser.call('listAudit'),
    await browser.call('listAudit', { query: { subjectId: owner.userId } }),
    await browser.call('listAudit', { query: { agentId } }),
    await browser.call('listAudit', { query: { departmentId } }),
  ],
  listDocuments: async ({ owner: { browser } }, { word, departmentId }) => [
    await browser.call('listDocuments', { query: { q: 'documento' } }),
    await browser.call('listDocuments'),
    await browser.call('listDocuments', { query: { q: word } }),
    await browser.call('listDocuments', { query: { departmentId } }),
  ],
  listAgents: async ({ owner }) => [await owner.browser.call('listAgents')],
  updateOrchestrator: async ({ owner, word }) => {
    const { tools: _, departmentId: __, ...input } = assistant(word, '')
    const { data } = await owner.browser.call('listAgents')
    // Whoever is not in the company is told nothing, not even that.
    const own = data.agents?.find(({ orchestrator }) => orchestrator)
    const body = { ...input, basedOn: own?.updatedAt ?? new Date().toISOString() }
    return [await owner.browser.call('updateOrchestrator', { body })]
  },
  listHalts: async ({ owner }) => [await owner.browser.call('listHalts')],
  getUsage: async ({ owner }) => [await owner.browser.call('getUsage')],
  createTask: async ({ owner, word }) => [
    await owner.browser.call('createTask', { body: { text: `${word} encargo`, budgetUsd: null } }),
  ],
  // After the one that asks for something: until then there is none with our word.
  listTasks: async ({ owner: { browser } }, { agentId, departmentId, taskId }) => [
    await browser.call('listTasks'),
    await browser.call('listTasks', { query: { agentId } }),
    await browser.call('listTasks', { query: { departmentId } }),
    await browser.call('listTasks', { query: { cursor: `9999999999999999_${taskId}` } }),
  ],
  listWaiting: async ({ owner }) => [await owner.browser.call('listWaiting')],
  listApprovals: async ({ owner: { browser } }, { agentId, approvalId }) => [
    await browser.call('listApprovals'),
    await browser.call('listApprovals', { query: { agentId } }),
    await browser.call('listApprovals', { query: { view: 'decided', agentId } }),
    await browser.call('listApprovals', { query: { cursor: `1_${approvalId}` } }),
    await browser.call('listApprovals', {
      query: { view: 'decided', cursor: `9999999999999999_${approvalId}` },
    }),
  ],
  getMailbox: async ({ owner }) => [await owner.browser.call('getMailbox')],
  listMailThreads: async ({ owner: { browser } }, { threadId, departmentId }) => [
    await browser.call('listMailThreads'),
    await browser.call('listMailThreads', { query: { departmentId } }),
    await browser.call('listMailThreads', { query: { cursor: `9999999999999999_${threadId}` } }),
  ],
  listOutgoing: async ({ owner: { browser } }, { outgoingId }) => [
    await browser.call('listOutgoing'),
    await browser.call('listOutgoing', { query: { status: 'failed' } }),
    await browser.call('listOutgoing', { query: { cursor: `9999999999999999_${outgoingId}` } }),
  ],
} satisfies Attacks

/**
 * They carry an id. With theirs, all have to be refused; and with ours all have to work, which is how
 * we know that the request was well made. In an order in which each one leaves what the next needs.
 */
const aimed = {
  switchOrganization: async ({ owner }, { orgId }) => [
    await owner.browser.call('switchOrganization', { body: { organizationId: orgId } }),
  ],
  savePlan: async ({ owner: { browser }, plan }, { agentId, personId, departmentId }) => {
    const results: Result[] = []
    for (const change of [
      { ref: { type: 'agent' as const, id: agentId } },
      { ref: { type: 'person' as const, id: personId } },
      { departmentId },
    ]) {
      const { current } = (await browser.call('getPlan')).data
      const baseVersion = current?.info.version ?? null
      const body = { plan: planWith(plan, change), baseVersion, note: null }
      results.push(await browser.call('savePlan', { body }))
    }
    return results
  },
  getPlanVersion: async ({ owner }, { version }) => [
    await owner.browser.call('getPlanVersion', { params: { version } }),
  ],
  restorePlanVersion: async ({ owner }, { version }) => [
    await owner.browser.call('restorePlanVersion', { params: { version } }),
  ],
  createInvitation: async ({ owner: { browser } }, { departmentId, recordId }) => [
    await browser.call('createInvitation', {
      body: {
        email: 'una@prueba.example',
        role: 'manager',
        managedDepartmentIds: [departmentId],
        personId: null,
      },
    }),
    await browser.call('createInvitation', {
      body: {
        email: 'otra@prueba.example',
        role: 'employee',
        managedDepartmentIds: [],
        personId: recordId,
      },
    }),
  ],
  updateMember: async (us, them) => {
    const { browser } = us.owner
    const [ourMember, theirMember] = [us, them].map(({ member }) => ({ userId: member.userId }))
    const body = { role: 'manager' as const, managedDepartmentIds: [], personId: null }
    return [
      await browser.call('updateMember', { params: theirMember, body }),
      await browser.call('updateMember', {
        params: ourMember,
        body: { ...body, managedDepartmentIds: [them.departmentId] },
      }),
      await browser.call('updateMember', {
        params: ourMember,
        body: { ...body, personId: them.recordId },
      }),
    ]
  },
  acceptInvitation: async ({ guest }, { guestInvitationId }) => [
    await guest.browser.call('acceptInvitation', { params: { invitationId: guestInvitationId } }),
  ],
  cancelInvitation: async ({ owner }, { invitationId }) => [
    await owner.browser.call('cancelInvitation', { params: { invitationId } }),
  ],

  getDocument: async ({ owner }, { documentId }) => [
    await owner.browser.call('getDocument', { params: { documentId } }),
  ],
  uploadDocument: async ({ owner, word }, { departmentId }) => [
    await owner.browser.call('uploadDocument', { body: paper(word, departmentId) }),
  ],
  updateDocument: async (us, them) => {
    const change = (documentId: string, departmentId: string) => {
      const { fileName: _, format: __, contentBase64: ___, ...body } = paper(us.word, departmentId)
      return us.owner.browser.call('updateDocument', { params: { documentId }, body })
    }
    return [
      await change(them.documentId, us.departmentId),
      await change(us.documentId, them.departmentId),
    ]
  },
  deleteDocument: async ({ owner }, { documentId }) => [
    await owner.browser.call('deleteDocument', { params: { documentId } }),
  ],

  getAgent: async ({ owner }, { idleAgentId }) => [
    await owner.browser.call('getAgent', { params: { agentId: idleAgentId } }),
  ],
  createAgent: async ({ owner, word }, { departmentId }) => [
    await owner.browser.call('createAgent', { body: assistant(word, departmentId) }),
  ],
  updateAgent: async (us, them) => {
    const params = { agentId: us.idleAgentId }
    const { data: own } = await us.owner.browser.call('getAgent', { params })
    const change = (agentId: string, departmentId: string) =>
      us.owner.browser.call('updateAgent', {
        params: { agentId },
        body: { ...assistant(us.word, departmentId), basedOn: own.updatedAt },
      })
    return [
      await change(them.idleAgentId, us.departmentId),
      await change(us.idleAgentId, them.departmentId),
    ]
  },
  haltAgents: async ({ owner: { browser }, word }, { idleAgentId, departmentId }) => [
    await browser.call('haltAgents', { body: stopOf('agent', idleAgentId, word) }),
    await browser.call('haltAgents', { body: stopOf('department', departmentId, word) }),
  ],
  updateDepartmentPolicy: async ({ owner }, { departmentId }) => [
    await owner.browser.call('updateDepartmentPolicy', {
      params: { departmentId },
      body: nothingOfItsOwn,
    }),
  ],
  // After that one, which leaves the agent of the fixtures with what it needs to answer.
  setMailbox: async ({ owner: { browser }, word, agentId }, them) => {
    const set = (address: string, readerId: string) =>
      browser.call('setMailbox', { body: { address, agentId: readerId } })
    return [
      await set(`${word}-clientes@prueba.example`, them.agentId),
      await set(`${them.word}-clientes@prueba.example`, agentId),
    ]
  },
  getMailThread: async ({ owner }, { threadId }) => [
    await owner.browser.call('getMailThread', { params: { threadId } }),
  ],
  resolveOutgoing: async ({ owner }, { outgoingId }) => [
    await owner.browser.call('resolveOutgoing', {
      params: { outgoingId },
      body: { outcome: 'discard' },
    }),
  ],
  deleteAgent: async ({ owner }, { idleAgentId }) => [
    await owner.browser.call('deleteAgent', { params: { agentId: idleAgentId } }),
  ],

  getTask: async ({ owner }, { taskId }) => [
    await owner.browser.call('getTask', { params: { taskId } }),
  ],
  getStepContext: async (us, them) => {
    const read = (taskId: string, stepId: string) =>
      us.owner.browser.call('getStepContext', { params: { taskId, stepId } })
    return [await read(them.taskId, them.stepId), await read(us.taskId, them.stepId)]
  },
  answerQuestion: async ({ owner, word }, { questionId }) => [
    await owner.browser.call('answerQuestion', {
      params: { questionId },
      body: { optionId: null, text: `${word} respuesta` },
    }),
  ],
  resumeTask: async ({ owner }, { stuckTaskId }) => [
    await owner.browser.call('resumeTask', {
      params: { taskId: stuckTaskId },
      body: { extraBudgetUsd: 1 },
    }),
  ],
  getApproval: async ({ owner }, { approvalId }) => [
    await owner.browser.call('getApproval', { params: { approvalId } }),
  ],
  reviseApproval: async ({ owner, word }, { approvalId }) => [
    await owner.browser.call('reviseApproval', {
      params: { approvalId },
      body: { contentHash: SEEN, args: { body: `${word} respuesta` } },
    }),
  ],
  decideApproval: async ({ owner }, { proposalId }) => [
    await owner.browser.call('decideApproval', {
      params: { approvalId: proposalId },
      body: { decision: 'approved', contentHash: SEEN, note: null },
    }),
  ],
  cancelTask: async ({ owner }, { taskId }) => [
    await owner.browser.call('cancelTask', { params: { taskId } }),
  ],

  updateDepartment: async (us, { departmentId }) => [
    await us.owner.browser.call('updateDepartment', {
      params: { departmentId },
      body: department(us),
    }),
  ],
  createResponsibility: async (us, { departmentId }) => [
    await us.owner.browser.call('createResponsibility', { body: { ...duty(us), departmentId } }),
  ],
  updateResponsibility: async (us, them) => [
    await us.owner.browser.call('updateResponsibility', {
      params: { responsibilityId: them.responsibilityId },
      body: { ...duty(us), departmentId: null },
    }),
    await us.owner.browser.call('updateResponsibility', {
      params: { responsibilityId: us.responsibilityId },
      body: { ...duty(us), departmentId: them.departmentId },
    }),
  ],
  getPerson: async ({ owner }, { personId }) => [
    await owner.browser.call('getPerson', { params: { personId } }),
  ],
  createPerson: async ({ owner: { browser } }, { departmentId, responsibilityId }) => [
    await browser.call('createPerson', { body: { ...record, departmentId } }),
    await browser.call('createPerson', {
      body: { ...record, responsibilityIds: [responsibilityId] },
    }),
  ],
  updatePerson: async (us, them) => {
    const change = async (company: Company, fields = {}) =>
      us.owner.browser.call('updatePerson', {
        params: { personId: company.personId },
        body: { ...record, ...fields, basedOn: await changedAt(company) },
      })
    return [
      await change(them),
      await change(us, { departmentId: them.departmentId }),
      await change(us, { responsibilityIds: [them.responsibilityId] }),
    ]
  },
  updateMyRecord: async ({ owner, member: { browser }, responsibilityId }, them) => {
    const { departmentId: _, ...own } = record
    const change = (basedOn: string) => {
      const body = { ...own, responsibilityIds: [them.responsibilityId], basedOn }
      return browser.call('updateMyRecord', { body })
    }
    // Whoever is not in the company is told nothing, not even whether they have a record.
    const { person } = (await browser.call('getMyRecord')).data
    if (!person) return [await change(new Date().toISOString())]
    // Nobody gives themselves a responsibility, but they can keep the one that they have been given.
    const given = await owner.browser.call('updatePerson', {
      params: { personId: person.id },
      body: { ...record, responsibilityIds: [responsibilityId], basedOn: person.updatedAt },
    })
    expect(given.status).toBe(200)
    const answer = await change(given.data.updatedAt)
    if (them.responsibilityId !== responsibilityId) expect(answer.error?.code).toBe('invalid')
    return [answer]
  },
  deletePerson: async ({ owner }, { recordId }) => [
    await owner.browser.call('deletePerson', { params: { personId: recordId } }),
  ],
  deleteResponsibility: async ({ owner }, { responsibilityId }) => [
    await owner.browser.call('deleteResponsibility', { params: { responsibilityId } }),
  ],
  removeMember: async ({ owner }, { member }) => [
    await owner.browser.call('removeMember', { params: { userId: member.userId } }),
  ],
  deleteDepartment: async ({ owner }, { emptyDepartmentId }) => [
    await owner.browser.call('deleteDepartment', { params: { departmentId: emptyDepartmentId } }),
  ],
} satisfies Attacks

/** Its link is what lets somebody see it, before having an account. It is looked at on its own. */
const BY_LINK = 'previewInvitation'

/** Asks for a link as somebody who has an inbox, but not theirs, and tries to use it for their account. */
async function withAnotherLink(path: string, { owner }: Company, rest = {}) {
  const email = 'intrusa@prueba.example'
  await app.browser().call('requestAccountLink', { body: { email } })
  const token = tokenIn((await accountMails(test, email)).at(-1))
  const answer = await app.browser().request('POST', path, { token, email: owner.email, ...rest })
  expect(answer.status).toBe(400)
  return [answer]
}

/** What belongs to no company: the accounts, by their name, and what does not answer in JSON. */
const apart = {
  requestAccountLink: async (_mine, { owner: { email } }) => [
    await app.browser().call('requestAccountLink', { body: { email } }),
  ],
  openAccountLink: (_mine, them) => withAnotherLink(endpoints.openAccountLink.path, them),
  choosePassword: (_mine, them) =>
    withAnotherLink(endpoints.choosePassword.path, them, { name: 'Intrusa', password: PASSWORD }),
  signIn: async (_mine, { owner }) => [await app.browser().signIn(owner.email, 'no-es-esta-clave')],
  signOut: async ({ owner }, them) => {
    const browser = app.browser()
    await browser.signIn(owner.email)
    const body = { userId: them.owner.userId, organizationId: them.orgId }
    return [await browser.request('POST', endpoints.signOut.path, body)]
  },
  /** From the start of time, going on from where they are and saying that it is there. */
  [`GET ${EVENT_STREAM_PATH}`]: async (us, them) => {
    const ask = (browser: Browser, orgId: string, last?: string) =>
      browser.request('GET', inOrganization(EVENT_STREAM_PATH, orgId), undefined, {
        ...(last && { 'last-event-id': last }),
      })
    const results = [await ask(us.owner.browser, them.orgId)]
    expect(results[0]).toMatchObject({ status: 403, error: { code: 'not_member' } })
    for (const { owner, word, orgId, outgoingId } of [us, mineForBoth]) {
      const continued = await ask(owner.browser, orgId, `${them.orgId}:0`)
      expect(continued.status).toBe(409)
      const stream = await listen(owner.browser, '?after=0')
      await expect.poll(stream.text).toContain(`${word} detalle`)
      await stream.close()
      const data = stream.text()
      expect(data, 'dice qué correo espera').toContain(outgoingId)
      results.push(continued, { status: 200, data, error: null, headers: new Headers() })
    }
    return results
  },
  /** Their file asked for in our company, and ours and theirs asked for in theirs. */
  [ORIGINAL]: async (us, them) => {
    const ask = async ({ owner }: Company, orgId: string, documentId: string) => {
      const path = DOCUMENT_ORIGINAL_PATH.replace('{documentId}', documentId)
      const answer = await owner.browser.raw('GET', inOrganization(path, orgId))
      const { status, headers } = answer
      return { status, data: await answer.text(), error: null, headers }
    }
    const { data: own } = await us.owner.browser.call('uploadDocument', {
      body: paper(us.word, us.departmentId),
    })
    expect(await ask(us, us.orgId, own.id)).toMatchObject({
      status: 200,
      data: `${us.word} por dentro`,
    })
    const results = [
      await ask(us, us.orgId, them.documentId),
      await ask(mineForBoth, us.orgId, them.documentId),
      await ask(us, them.orgId, them.documentId),
      await ask(us, them.orgId, own.id),
    ]
    expect(results.map(({ status }) => status)).toEqual([404, 404, 403, 403])
    return results
  },
  /** The same list for everybody: it says what an agent could do, not what theirs do. */
  listTools: async ({ owner }) => [await owner.browser.call('listTools')],
  // There is no word in the limits, so these two are looked at by their departments.
  getPolicy: async (us) => {
    const results: Result[] = []
    for (const { owner, departmentId } of [us, mineForBoth]) {
      const answer = await owner.browser.call('getPolicy')
      expect(answer.data.departments.map((one) => one.departmentId)).toContain(departmentId)
      results.push(answer)
    }
    return results
  },
  updateOrganizationPolicy: async (us) => {
    const results: Result[] = []
    for (const { owner, departmentId } of [us, mineForBoth]) {
      const { organization } = (await owner.browser.call('getPolicy')).data
      const body = { ...organization, perTaskUsd: 0.2 }
      const answer = await owner.browser.call('updateOrganizationPolicy', { body })
      expect(answer.data.departments.map((one) => one.departmentId)).toContain(departmentId)
      results.push(answer)
    }
    return results
  },
  'GET /api/openapi.json': async ({ owner }) => [
    await owner.browser.request('GET', '/api/openapi.json'),
  ],
} satisfies Record<string, Attack>

/** The routes of packages/contracts: by name, or as they are written the ones that send a stream. */
const inContracts = new Map<string, string>([
  ...Object.entries(endpoints).map(([name, endpoint]) => [name, keyOf(endpoint)] as const),
  ...streamRoutes.map((route) => [keyOf(route), keyOf(route)] as const),
])
/** The only one that is not there. */
const NOT_IN_CONTRACTS = ['GET /api/openapi.json']

/** As Hono and packages/contracts write it, each in its own way. */
function keyOf({ method, path }: { method: string; path: string }) {
  return `${method.toUpperCase()} ${path.replace(/\{(\w+)\}/g, ':$1')}`
}
/** What is not a route but a check that all of them share. */
const SHARED = 'ALL /api/*'
const routes = () => [...new Set(app.app.routes.map(keyOf))].filter((key) => key !== SHARED)

/** Every row of a company and of its people, in the business tables and in the ones of accounts. */
async function photoOf({ orgId, owner, member, guest }: Company) {
  const { rows: tables } = await admin.query<{ name: string; column: string }>(`
    SELECT format('%I.%I', table_schema, table_name) AS name, min(column_name) AS column
    FROM information_schema.columns
    WHERE table_schema IN ('public', 'auth')
      AND (column_name IN ('org_id', 'organization_id')
        OR (table_schema = 'auth' AND table_name IN ('account', 'session') AND column_name = 'user_id')
        OR (table_schema = 'auth' AND table_name IN ('organization', 'user') AND column_name = 'id'))
    GROUP BY 1 ORDER BY 1`)
  const ids = [orgId, owner.userId, member.userId, guest.userId]
  const photo: Record<string, unknown[]> = {}
  for (const { name, column } of tables) {
    const { rows } = await admin.query(
      `SELECT to_jsonb(t) AS row FROM ${name} t WHERE ${column} = ANY($1::uuid[]) ORDER BY 1`,
      [ids],
    )
    photo[name] = rows.map(({ row }) => row)
  }
  return photo
}

/** Everything that would give them away: their word and each one of their ids. */
const tracesOf = ({ word, owner, member, guest, plan: _, version: __, ...ids }: Company) => [
  word,
  ...[owner, member, guest].flatMap(({ userId, email }) => [userId, email]),
  ...Object.values(ids),
]

async function attack(act: Attack, us = mine) {
  const before = await photoOf(theirs)
  const results = await act(us, theirs)
  expect(await photoOf(theirs), 'no ha cambiado nada').toEqual(before)
  expect(results).not.toEqual([])
  return results.map(({ status, error, data, headers }) => {
    const text = JSON.stringify([data, [...headers]])
    const seen = tracesOf(theirs).filter((trace) => text.includes(trace))
    expect(seen, `no se ve nada suyo en ${text}`).toEqual([])
    return { status, code: error?.code, text }
  })
}
const built = Object.entries({ ...plain, ...aimed }).filter(([name]) => isBuilt(name))
const ofCompany = (name: string) => endpoints[name as EndpointName].access === 'company'

describe('the attack', () => {
  it('covers every route in packages/contracts, or says which spec brings it', () => {
    const attacked = [plain, aimed, apart].flatMap((group) => Object.keys(group))
    const covered = new Set([...attacked, BY_LINK, ...pending.map(({ name }) => name)])
    expect([...covered].toSorted()).toEqual([...inContracts.keys(), ...NOT_IN_CONTRACTS].toSorted())
    expect(new Set(pending.map(({ name }) => name)).size, 'cada una, una vez').toBe(pending.length)
  })

  it('covers every route the server has, so that a new one is attacked too', () => {
    const there = [...inContracts].filter(([name]) => isBuilt(name)).map(([, route]) => route)
    expect(routes().toSorted()).toEqual([...there, ...NOT_IN_CONTRACTS].toSorted())
  })

  it.each(pending)('$name is still to come, with spec $spec', async ({ name }) => {
    const [method = '', path = ''] = inContracts.get(name)?.split(' ') ?? []
    const address = path.replace(/:\w+/g, mine.agentId)
    const body = method === 'GET' ? undefined : {}
    const { status, error } = await mine.owner.browser.request(method, address, body)
    expect([status, error?.message]).toEqual([404, 'Esa ruta no existe.'])
  })

  it('has something to look for in every table', async () => {
    const photo = await photoOf(theirs)
    const { rows } = await admin.query<{ name: string }>(
      `SELECT format('public.%I', relname) AS name FROM pg_class
       WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p')`,
    )
    expect(Object.keys(photo)).toEqual(expect.arrayContaining(rows.map(({ name }) => name)))
    expect(Object.keys(photo).filter((table) => photo[table]?.length === 0)).toEqual([])
  })
})

describe('the company that a request says', () => {
  // What their owner would ask for, word for word, but from our session.
  it.each(built.filter(([name]) => ofCompany(name)))(
    '%s does not do it for whoever is not in it',
    async (_name, act) => {
      const answers = await attack(act, through(mine.owner.browser, theirs))
      expect(answers.map(({ status, code }) => [status, code])).toEqual(
        answers.map(() => [403, 'not_member']),
      )
    },
  )

  it('has to be said in every route, and it does not matter whether it exists', async () => {
    const { browser } = mine.owner
    const described = [
      ...Object.values(endpoints)
        .filter(({ access }) => access === 'company')
        .map((route) => ({ ...route, inAddress: false })),
      ...streamRoutes.map((route) => ({ ...route, inAddress: true })),
    ]
    const there = new Set(routes())
    const asked = described.filter((route) => there.has(keyOf(route)))
    expect(asked.length).toBeGreaterThan(12)
    for (const { method, path: route, inAddress } of asked) {
      const path = route.replace(/\{(\w+)\}/g, mine.member.userId)
      const ask = async (orgId: string | null) => {
        const body = method === 'get' ? undefined : {}
        const { status, data } = await (inAddress
          ? browser.request(method.toUpperCase(), orgId ? inOrganization(path, orgId) : path, body)
          : browser.request(
              method.toUpperCase(),
              path,
              body,
              orgId ? { [ORGANIZATION_HEADER]: orgId } : {},
            ))
        return `${status} ${JSON.stringify(data)}`
      }
      const said = new Set<string>()
      for (const orgId of [theirs.orgId, theirs.agentId, 'inventada']) said.add(await ask(orgId))
      expect(said.size, `${method} ${route}`).toBe(1)
      expect([...said][0], `${method} ${route}`).toMatch(/^403 .*not_member/)
      expect(await ask(null), `${method} ${route}`).toMatch(/^400 .*invalid/)
    }
  })
})

describe('one company, against another', () => {
  it.each(Object.entries(plain).filter(([name]) => isBuilt(name)))(
    '%s brings what is ours and nothing of theirs',
    async (name, act) => {
      for (const us of ofCompany(name) ? [mine, mineForBoth] : [mine]) {
        const [first, ...rest] = await attack(act, us)
        expect(first).toMatchObject({ status: 200, text: expect.stringContaining(mine.word) })
        for (const { status, text } of rest) expect(status, text).toBeLessThan(500)
      }
    },
  )

  it.each(Object.entries(aimed).filter(([name]) => isBuilt(name)))(
    '%s is refused with their ids, also for whoever is in both, and works with ours',
    async (name, act) => {
      for (const us of ofCompany(name) ? [mine, mineForBoth] : [mine]) {
        for (const { status, text } of await attack(act, us)) {
          expect([400, 403, 404, 409], text).toContain(status)
        }
      }
      for (const { status, data } of await act(mine, mine)) {
        expect(status, JSON.stringify(data)).toBe(200)
      }
    },
  )

  it.each(Object.entries(apart))('%s says nothing about them', async (_name, act) => {
    for (const { status, text } of await attack(act)) expect(status, text).toBeLessThan(500)
  })

  it('shows an invitation to whoever has its link, and only what the link is for', async () => {
    const params = { invitationId: theirs.invitationId }
    const { data } = await mine.owner.browser.call(BY_LINK, { params })
    expect(data).toEqual({
      organizationName: 'zafiro empresa',
      email: 'zafiro@prueba.example',
      role: 'manager',
      status: 'pending',
    })
  })
})

describe('the routes of Better Auth that we do not use', () => {
  it('are closed: its companies know nothing of our permissions', async () => {
    const open = new Set(routes())
    const closed = app.auth.routes.filter((route) => !open.has(keyOf(route)))
    expect(closed.length).toBeGreaterThan(40)
    const { orgId, member, invitationId, owner } = theirs
    const everyName = {
      organizationId: orgId,
      userId: member.userId,
      memberId: member.userId,
      memberIdOrEmail: member.email,
      invitationId,
      email: owner.email,
      newEmail: 'intrusa@prueba.example',
      role: 'owner',
      id: orgId,
    }
    await attack(async ({ owner: { browser } }) => {
      const results: Result[] = []
      for (const { method, path } of closed) {
        const address = path.replace(/:\w+/g, orgId)
        const result = await (method === 'GET'
          ? browser.request(method, `${address}?${new URLSearchParams(everyName)}`)
          : browser.request(method, address, everyName))
        expect([result.status, result.error?.message], `${method} ${path}`).toEqual([
          404,
          'Esa ruta no existe.',
        ])
        results.push(result)
      }
      return results
    })
  })
})

describe('without having signed in', () => {
  it('every route asks who you are, except the few that come before that', async () => {
    const answered: string[] = []
    for (const key of routes()) {
      const [method = '', path = ''] = key.split(' ')
      const address = path.replace(/:\w+/g, theirs.invitationId)
      const body = method === 'GET' ? undefined : {}
      const { status } = await app.browser().request(method, address, body)
      if (status !== 401) answered.push(key)
    }
    expect(answered.toSorted()).toEqual([
      'GET /api/invitations/:invitationId/preview',
      'GET /api/openapi.json',
      'POST /api/account/link',
      'POST /api/account/link/open',
      'POST /api/account/password',
      'POST /api/auth/sign-in/email',
    ])
  })
})

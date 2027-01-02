import { randomUUID } from 'node:crypto'
import type { DataUsed } from '@office/contracts'
import type { WaitingItem } from '@office/contracts/api'
import { brisaNorte } from '@office/testkit'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { OrgTx } from '../../src/db/index.ts'
import type { OrgContext } from '../../src/http/context.ts'
import {
  decideApproval,
  listApprovals,
  readApproval,
  readWaiting,
} from '../../src/modules/approvals/index.ts'
import { action } from '../../src/modules/approvals/tables.ts'
import { auditLog } from '../../src/modules/audit/tables.ts'
import { tasksOfActions, waitingInTasks } from '../../src/modules/work/index.ts'
import { question, task, taskDepartment } from '../../src/modules/work/tables.ts'
import { seedCompany } from '../../src/seed/demo.ts'
import { home, support } from './action-bench.ts'
import { addAction } from './actions.ts'
import { openTestApp, type TestApp } from './app.ts'
import { addDocuments } from './documents.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { createPerson } from './people.ts'
import { addStep, addTask, orchestrator, personIn } from './work.ts'

// «Te esperan N cosas» (spec 301): to each one, what they can solve and nothing else. And the approvals, which are
// for whoever decides about them or can read their task.

let test: TestDatabase
let app: TestApp
const [elsewhere = ''] = brisaNorte.departments.map(({ id }) => id).filter((id) => id !== home)
const inCompany = <T>(run: (tx: OrgTx) => Promise<T>) => test.database.withOrg(brisaNorte.id, run)

let marta: OrgContext
/** Runs the department of support, and another one. */
let nuria: OrgContext
let ivan: OrgContext
/** Reads the work of support, and decides nothing. */
let ana: OrgContext
let auditor: OrgContext
beforeAll(async () => {
  test = await createTestDatabase()
  app = await openTestApp(test)
  await seedCompany(test.config, test.database, brisaNorte)
  const { database } = test
  marta = personIn(database, 'Marta Quiroga', 'owner')
  nuria = personIn(database, 'Nuria Campos', 'manager', { manages: [home] })
  ivan = personIn(database, 'Iván Peralta', 'manager', { manages: [elsewhere] })
  const colleague = brisaNorte.people.find(({ departmentId }) => departmentId === home)
  ana = personIn(database, colleague?.name ?? '', 'employee')
  auditor = personIn(database, 'Olga Auditora', 'auditor')
})
beforeEach(async () => {
  // What the ones before left is over: each test looks at its own.
  await inCompany(async (tx) => {
    await tx.update(task).set({ status: 'cancelled', closedAt: new Date() })
    await tx.update(question).set({ status: 'withdrawn' })
    const by = { type: 'system', id: null, label: 'Prueba' } as const
    await tx
      .update(action)
      .set({ status: 'withdrawn', decidedBy: by, decidedAt: new Date() })
      .where(eq(action.status, 'pending'))
  })
})
afterAll(async () => {
  await app?.close()
  await test?.destroy()
})

const waitingFor = async (who: OrgContext): Promise<WaitingItem[]> =>
  (await readWaiting(who, { tasks: tasksOfActions, others: [waitingInTasks] })).items
const idsFor = async (who: OrgContext) => (await waitingFor(who)).map(({ id }) => id)
/** To whom it is shown, of all of them. */
async function seenBy(id: string) {
  const all = { marta, nuria, ivan, ana, auditor }
  const seen: string[] = []
  for (const [name, who] of Object.entries(all))
    if ((await idsFor(who)).includes(id)) seen.push(name)
  return seen
}

/** A task that has gone through some department, asked for by somebody. */
const newTask = (
  fields: Partial<typeof task.$inferInsert> = {},
  { through = home as string | null, by = marta } = {},
) =>
  inCompany(async (tx) => {
    const taskId = await addTask(tx, {
      title: 'Contestar a Inés',
      status: 'working',
      requestedBy: by.actor,
      ...fields,
    })
    if (through) await tx.insert(taskDepartment).values({ taskId, departmentId: through })
    return taskId
  })
const propose = async (fields: Partial<typeof action.$inferInsert> = {}, where = {}) => {
  const taskId = fields.taskId ?? (await newTask({ status: 'waiting_approval' }, where))
  const id = await inCompany((tx) =>
    addAction(tx, {
      agentId: support.id,
      agentName: support.name,
      departmentId: home,
      ...fields,
      taskId,
    }),
  )
  return { id, taskId }
}
const stop = async (
  stopped: 'stuck' | 'budget_stopped',
  fields: Partial<typeof task.$inferInsert> = {},
  where = {},
) => {
  const taskId = await newTask({ status: stopped, ...fields }, where)
  await inCompany((tx) =>
    addStep(tx, {
      taskId,
      kind: 'work',
      status: 'started',
      agentId: support.id,
      party: { type: 'agent', id: support.id, label: support.name },
      stopped,
      summary: 'No contesta desde hace un rato.',
    }),
  )
  return taskId
}
const asking = async (
  about: 'information' | 'responsibility',
  fields = {},
  where = {},
  askedAt = new Date(),
) => {
  const taskId = await newTask({ status: 'waiting_person', ...fields }, where)
  const id = randomUUID()
  await inCompany(async (tx) => {
    const stepId = await addStep(tx, {
      taskId,
      kind: 'plan',
      status: 'done',
      index: 7,
      finishedAt: new Date(),
    })
    await tx.insert(question).values({
      id,
      taskId,
      stepId,
      agentId: orchestrator.id,
      about,
      text: '¿De qué va esto?',
      suggestions: [],
      askedAt,
    })
  })
  return { id, taskId }
}

describe('what waits for somebody', () => {
  it('goes first what has a time, by that time, and then what has been waiting the longest', async () => {
    const at = (minutes: number) => new Date(Date.UTC(2031, 0, 1, 0, minutes))
    const late = await propose({ requestedAt: at(0), expiresAt: at(50) })
    const soon = await propose({ requestedAt: at(5), expiresAt: at(40) })
    const stuck = await stop('stuck', { updatedAt: at(3) })
    const broke = await stop('budget_stopped', { updatedAt: at(2) })
    const asked = await asking('information', {}, {}, at(1))
    const items = await waitingFor(marta)
    expect(items.map(({ id }) => id)).toEqual([soon.id, late.id, asked.id, broke, stuck])
    expect(items).toEqual([
      {
        kind: 'approval',
        id: soon.id,
        title: 'Responder a un cliente',
        detail: `Lo pide «${support.name}».`,
        taskId: soon.taskId,
        desk: { type: 'agent', id: support.id },
        since: at(5).toISOString(),
        dueAt: at(40).toISOString(),
      },
      expect.objectContaining({ kind: 'approval', id: late.id }),
      {
        kind: 'question',
        id: asked.id,
        title: '¿De qué va esto?',
        detail: 'Contestar a Inés',
        taskId: asked.taskId,
        desk: { type: 'agent', id: orchestrator.id },
        since: at(1).toISOString(),
        dueAt: null,
      },
      {
        kind: 'budget_task',
        id: broke,
        title: 'Contestar a Inés',
        detail: 'No contesta desde hace un rato.',
        taskId: broke,
        desk: { type: 'agent', id: support.id },
        since: at(2).toISOString(),
        dueAt: null,
      },
      expect.objectContaining({ kind: 'stuck_task', id: stuck }),
    ])
  })

  it('is an approval only for whoever can decide about it, and while there is time', async () => {
    const { id } = await propose()
    // The auditor and her colleague can read the task, and that is not enough.
    expect(await seenBy(id)).toEqual(['marta', 'nuria'])
    const ofNobody = await propose({ departmentId: null })
    expect(await seenBy(ofNobody.id)).toEqual(['marta'])
    const gone = await propose({ expiresAt: new Date(Date.now() - 1000) })
    expect(await seenBy(gone.id)).toEqual([])
    const allowed = await propose({ rule: null, status: 'allowed' })
    expect(await seenBy(allowed.id)).toEqual([])
  })

  it('does not name a task that whoever decides cannot read', async () => {
    const { id } = await propose({}, { through: null })
    const [item] = (await waitingFor(nuria)).filter((one) => one.id === id)
    expect(item).toMatchObject({ kind: 'approval', taskId: null })
    const [own] = (await waitingFor(marta)).filter((one) => one.id === id)
    expect(own?.taskId).not.toBeNull()
  })

  it('is a question only for whoever can answer it', async () => {
    const { id } = await asking('information')
    // Nuria asks the orchestrator for things and reads support; Iván cannot read this one.
    expect(await seenBy(id)).toEqual(['marta', 'nuria'])
    // Whoever asked for it can say what it was about, and not whose it is.
    const hers = await asking('information', {}, { by: ana })
    expect(await seenBy(hers.id)).toEqual(['marta', 'nuria', 'ana'])
    const whose = await asking('responsibility', {}, { by: ana })
    expect(await seenBy(whose.id)).toEqual(['marta', 'nuria'])
  })

  it('is what nobody goes on with, for whoever can go on with it', async () => {
    const stuck = await stop('stuck')
    expect(await seenBy(stuck)).toEqual(['marta', 'nuria'])
    expect(await seenBy(await stop('stuck', {}, { by: ana }))).toEqual(['marta', 'nuria', 'ana'])
  })

  it('is what has run out of money, only for whoever can give it more', async () => {
    expect(await seenBy(await stop('budget_stopped', {}, { by: ana }))).toEqual(['marta', 'nuria'])
    // It has also gone through a department that is not hers, and the money would be for both.
    const both = await stop('budget_stopped')
    await inCompany((tx) =>
      tx.insert(taskDepartment).values({ taskId: both, departmentId: elsewhere }),
    )
    expect(await seenBy(both)).toEqual(['marta'])
  })

  it('is also that of a task that came out of another one, for whoever asked for the first', async () => {
    const mother = await newTask({}, { by: ana })
    const agent = { type: 'agent', id: support.id, label: support.name } as const
    const from = { parentTaskId: mother, requestedBy: agent, origin: 'agent' as const }
    const asked = await asking('information', from, { through: elsewhere })
    expect(await seenBy(asked.id)).toEqual(['marta', 'ivan', 'ana'])
    const stuck = await stop('stuck', from, { through: elsewhere })
    expect(await seenBy(stuck)).toEqual(['marta', 'ivan', 'ana'])
    // The money is that of the mother, and it goes through both departments.
    const broke = await stop('budget_stopped', from, { through: elsewhere })
    expect(await seenBy(broke)).toEqual(['marta'])
  })

  it('is over as soon as its task is closed', async () => {
    const [asked, stuck] = [await asking('information'), await stop('stuck')]
    await inCompany((tx) => tx.update(task).set({ closedAt: new Date(), status: 'failed' }))
    expect(await idsFor(marta)).not.toContain(asked.id)
    expect(await idsFor(marta)).not.toContain(stuck)
  })
})

describe('the list of approvals', () => {
  const list = (who: OrgContext, query: Partial<Parameters<typeof listApprovals>[1]> = {}) =>
    listApprovals(who, { limit: 30, view: 'pending', ...query }, tasksOfActions)
  const idsIn = async (who: OrgContext, query = {}) =>
    (await list(who, query)).approvals.map(({ id }) => id)

  it('is for whoever decides and for whoever can read the task, and for nobody else', async () => {
    const { id } = await propose()
    for (const who of [marta, nuria, ana, auditor]) expect(await idsIn(who)).toContain(id)
    expect(await idsIn(ivan)).not.toContain(id)
    // Whoever asked for it too, wherever it has gone.
    const his = await propose({}, { by: ivan })
    expect(await idsIn(ivan)).toEqual([his.id])
    // And whoever decides about one of a task that they cannot read, without its name.
    const apart = await propose({}, { through: null })
    const { approvals } = await list(nuria)
    expect(approvals.find(({ id }) => id === apart.id)).toMatchObject({ taskTitle: null })
    expect(await idsIn(ana)).not.toContain(apart.id)
  })

  it('goes page by page: what waits from the oldest, and what is decided from the last', async () => {
    const at = (minutes: number) => new Date(Date.UTC(2032, 0, 1, 0, minutes))
    const agentId = randomUUID()
    const pending: string[] = []
    const decided: string[] = []
    const by = { type: 'user', id: marta.session.user.id, label: 'Marta Quiroga' } as const
    for (const minute of [1, 2, 3, 3, 4]) {
      pending.push((await propose({ agentId, requestedAt: at(minute), expiresAt: at(90) })).id)
      const how = { status: 'approved', decidedBy: by, decidedAt: at(10 + minute) } as const
      decided.push((await propose({ agentId, ...how, expiresAt: at(90) })).id)
    }
    async function pagesOf(view: 'pending' | 'decided') {
      const all: string[] = []
      let cursor: string | undefined
      do {
        const page = await list(marta, { agentId, view, limit: 2, ...(cursor && { cursor }) })
        expect(page.approvals.length).toBeLessThanOrEqual(2)
        all.push(...page.approvals.map(({ id }) => id))
        cursor = page.nextCursor ?? undefined
      } while (cursor)
      return all
    }
    const [waiting, over] = [await pagesOf('pending'), await pagesOf('decided')]
    expect(waiting.toSorted()).toEqual(pending.toSorted())
    expect([waiting[0], waiting[1], waiting[4]]).toEqual([pending[0], pending[1], pending[4]])
    expect(over.toSorted()).toEqual(decided.toSorted())
    expect([over[0], over[3], over[4]]).toEqual([decided[4], decided[1], decided[0]])
  })

  it('does not say when what is decided was asked for, nor has what nobody had to look at', async () => {
    const agentId = randomUUID()
    const by = { type: 'user', id: marta.session.user.id, label: 'Marta Quiroga' } as const
    const requestedAt = new Date(Date.UTC(2033, 2, 4, 5, 6, 7))
    const how = { decidedBy: by, decidedAt: new Date(Date.UTC(2033, 2, 5)), requestedAt }
    const expiresAt = new Date(Date.UTC(2033, 2, 11))
    await propose({ agentId, status: 'approved', ...how, expiresAt })
    await propose({ agentId, rule: null, status: 'allowed' })
    const all = JSON.stringify(await list(marta, { agentId, view: 'decided' }))
    expect(all).toContain('2033-03-05')
    expect(all).not.toMatch(/2033-03-(04|11)/)
    expect(all).not.toContain(String(requestedAt.getTime()))
    expect((await list(marta, { agentId, view: 'decided' })).approvals).toHaveLength(1)
    expect(await idsIn(marta, { agentId })).toEqual([])
  })

  it('does not say when one was changed for another, which is when that one was asked for', async () => {
    const agentId = randomUUID()
    const by = { type: 'user', id: marta.session.user.id, label: 'Marta Quiroga' } as const
    const changedAt = new Date(Date.UTC(2034, 2, 4, 5, 6, 7))
    const all = { agentId, decidedBy: by, expiresAt: new Date(Date.UTC(2034, 3)) }
    const approved = { status: 'approved', decidedAt: new Date(Date.UTC(2034, 2, 5)) } as const
    const { id: next, taskId } = await propose({ ...all, ...approved, requestedAt: changedAt })
    const changed = { status: 'superseded', supersededBy: next, decidedAt: changedAt } as const
    await propose({ ...all, ...changed, taskId })
    await propose({ ...all, ...changed, taskId })
    let cursor: string | undefined
    const pages: string[] = []
    do {
      // One by one: where a page ends may say when what is in it was.
      const page = await list(marta, {
        agentId,
        view: 'decided',
        limit: 1,
        ...(cursor && { cursor }),
      })
      pages.push(JSON.stringify(page))
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    expect(pages).toHaveLength(3)
    const said = pages.join()
    expect(said).toContain('2034-03-05')
    expect(said).not.toContain('2034-03-04')
    expect(said).not.toContain(String(changedAt.getTime()).slice(0, -3))
  })

  it('goes on from where it was although that one is not there any more', async () => {
    const agentId = randomUUID()
    const [first, second] = [await propose({ agentId }), await propose({ agentId })]
    const { nextCursor } = await list(marta, { agentId, limit: 1 })
    const by = { decidedBy: marta.actor, decidedAt: new Date() }
    await inCompany((tx) =>
      tx
        .update(action)
        .set({ status: 'approved', ...by })
        .where(eq(action.id, first.id)),
    )
    expect(await idsIn(marta, { agentId, cursor: nextCursor ?? '' })).toEqual([second.id])
  })

  it('does not take as a page what is not one, nor an id that is not one', async () => {
    const { id: unseen } = await propose()
    for (const cursor of ['', 'nada', 'z'.repeat(36), `1_${unseen}`, `${unseen}_2`, randomUUID()]) {
      await expect(list(marta, { cursor }), cursor).rejects.toMatchObject({ code: 'invalid' })
    }
    // Nor is it for whoever could not see the one where it ends.
    const other = list(ivan, { cursor: unseen })
    await expect(other).rejects.toMatchObject({ code: 'invalid' })
    // One that nobody has decided about has no place among those that are decided.
    const undecided = list(marta, { view: 'decided', cursor: unseen })
    await expect(undecided).rejects.toMatchObject({ code: 'invalid' })
    expect(await idsIn(marta, { agentId: 'no-es-un-id' })).toEqual([])
  })
})

describe('one approval', () => {
  const by = () => ({ type: 'user', id: marta.session.user.id, label: 'Marta Quiroga' }) as const
  const now = () => new Date()
  const outcomeOf = async (fields: Partial<typeof action.$inferInsert>) => {
    const { id } = await propose(fields)
    return (await readApproval(marta, id, tasksOfActions)).outcome
  }

  it('says whether what was approved has been done, or why not', async () => {
    const approved = { status: 'approved', decidedBy: by(), decidedAt: now() } as const
    expect(await outcomeOf({})).toBeNull()
    expect(await outcomeOf(approved)).toBeNull()
    expect(await outcomeOf({ ...approved, outcome: 'done', carriedOutAt: now() })).toEqual({
      status: 'done',
      detail: null,
    })
    const failed = { outcome: 'failed', detail: 'Ya no se puede.', carriedOutAt: now() } as const
    expect(await outcomeOf({ ...approved, ...failed })).toEqual({
      status: 'failed',
      detail: 'Ya no se puede.',
    })
  })

  it('is not turned down without saying why', async () => {
    const { id, taskId } = await propose()
    const { browser } = await app.signedIn({ orgId: brisaNorte.id, role: 'owner' })
    const params = { approvalId: id }
    const { contentHash } = (await browser.call('getApproval', { params })).data
    for (const note of [null, '', '   ']) {
      const body = { decision: 'rejected', contentHash, note } as never
      expect((await browser.call('decideApproval', { params, body })).error?.code).toBe('invalid')
    }
    expect((await readApproval(marta, id, tasksOfActions)).status).toBe('pending')
    const body = { decision: 'rejected', contentHash, note: 'No es verdad.' } as const
    const { data } = await browser.call('decideApproval', { params, body })
    expect(data).toMatchObject({ status: 'rejected', taskId, decided: { note: 'No es verdad.' } })
  })
})

describe('what was in front of the agent', () => {
  const used = (fields: Partial<DataUsed>): DataUsed => ({
    kind: 'document',
    id: randomUUID(),
    label: 'Secreto de otro',
    sensitivity: 'sensitive',
    trusted: true,
    ...fields,
  })
  const labelsFor = async (who: OrgContext, id: string) =>
    (await readApproval(who, id, tasksOfActions)).action.dataUsed.map(({ label }) => label)
  const CLOSED = 'Algo que no puedes abrir'

  it('of a record that is deleted afterwards does not say any more what they were called', async () => {
    const owner = await app.signedIn({ name: 'Olga Dueña', orgId: brisaNorte.id, role: 'owner' })
    const name = 'Zoraida Quintana'
    const { data: gone } = await createPerson(owner.browser, name, { departmentId: home })
    const person = { kind: 'person', id: gone.id, label: name } as const
    const { id } = await propose({ dataUsed: [used(person)] })
    expect(await labelsFor(marta, id)).toEqual([name])
    const params = { personId: gone.id }
    expect((await owner.browser.call('deletePerson', { params })).status).toBe(200)

    // It is still there, for a person to decide.
    expect(await idsFor(marta)).toContain(id)
    const approval = await readApproval(marta, id, tasksOfActions)
    expect(approval.status).toBe('pending')
    const { contentHash } = approval
    const decision = { decision: 'rejected', contentHash, note: 'No.' } as const
    const everything = [
      approval,
      await listApprovals(marta, { limit: 30, view: 'pending' }, tasksOfActions),
      await waitingFor(marta),
      await decideApproval(marta, id, decision, tasksOfActions),
      await listApprovals(marta, { limit: 30, view: 'decided' }, tasksOfActions),
    ]
    expect(JSON.stringify(everything)).not.toContain(name)
    const audited = await inCompany((tx) => tx.select().from(auditLog))
    const about = audited.filter(({ subject }) => subject.id === id)
    expect(about).toHaveLength(1)
    expect(JSON.stringify(about)).not.toContain(name)
    expect(JSON.stringify(about)).toContain(gone.id)
  })

  it('is told by its name to whoever asked for it, when it is what came out of it', async () => {
    const elena = personIn(test.database, 'Elena Rivas', 'employee')
    const taskId = await newTask({ status: 'waiting_approval' }, { by: elena })
    const [offer, prices] = await inCompany((tx) =>
      addDocuments(tx, [
        { title: 'Oferta para Elena', departmentId: home, kind: 'offer', taskId },
        { title: 'Tarifa', departmentId: home },
      ]),
    )
    const { id } = await propose({
      taskId,
      dataUsed: [
        used({ id: offer?.id ?? '', label: 'Oferta para Elena' }),
        used({ id: prices?.id ?? '' }),
      ],
    })
    expect(await labelsFor(elena, id)).toEqual(['Oferta para Elena', CLOSED])
    // And not to whoever reads the task because it goes through their department.
    await inCompany((tx) => tx.insert(taskDepartment).values({ taskId, departmentId: elsewhere }))
    expect(await labelsFor(ivan, id)).toEqual([CLOSED, CLOSED])
  })

  it('is told without its name to whoever could not open it, whatever it is', async () => {
    const other = await newTask({ title: 'Secreto de otro' }, { through: elsewhere })
    const own = await newTask({ status: 'waiting_approval' })
    const { id } = await propose({
      taskId: own,
      dataUsed: [
        used({}),
        used({ kind: 'mail' }),
        used({ kind: 'client' }),
        used({ kind: 'device' }),
        used({ kind: 'task', id: other }),
        used({ kind: 'task', id: own, label: 'La suya' }),
      ],
    })
    const hidden = Array.from({ length: 5 }, () => CLOSED)
    expect(await labelsFor(nuria, id)).toEqual([...hidden, 'La suya'])
    // A document that is not there any more nobody can open. The rest, whoever reads everything.
    expect(await labelsFor(marta, id)).toEqual([
      CLOSED,
      ...Array.from({ length: 4 }, () => 'Secreto de otro'),
      'La suya',
    ])
  })
})

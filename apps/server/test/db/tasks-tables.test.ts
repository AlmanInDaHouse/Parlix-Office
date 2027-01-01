import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { OrgTx } from '../../src/db/index.ts'
import { department } from '../../src/modules/org/tables.ts'
import { question, task, taskDepartment, taskStep } from '../../src/modules/work/tables.ts'
import { type AgentCompany, agentCompany } from './agents.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { addStep, addTask } from './work.ts'

// What the database does not let happen, whatever the code that writes in it says (spec 203).

let test: TestDatabase
let us: AgentCompany
beforeAll(async () => {
  test = await createTestDatabase()
  us = await agentCompany(test)
})
afterAll(() => test?.destroy())

/** What Postgres says no with, or null when it does not mind. */
const refusal = (work: (tx: OrgTx) => Promise<unknown>) =>
  us.inCompany(work).then(
    () => null,
    (error: Error) => {
      const { constraint, code } = error.cause as { constraint?: string; code?: string }
      return constraint ?? code
    },
  )
const NOT_ALLOWED = '42501'

describe('a review', () => {
  const work = (tx: OrgTx) => addStep(tx, { agentId: us.seller, status: 'started' })
  const reviewOf = (
    tx: OrgTx,
    reviewsStepId: string,
    fields: { agentId: string | null; reviewsAgentId: string | null },
  ) => addStep(tx, { index: 1, kind: 'review', reviewsStepId, ...fields })

  it('is of somebody else', async () => {
    const by = (agentId: string) =>
      refusal(async (tx) => reviewOf(tx, await work(tx), { agentId, reviewsAgentId: us.seller }))
    expect(await by(us.seller)).toBe('task_step_nobody_reviews_their_own')
    expect(await by(us.orchestrator)).toBeNull()
  })

  it('cannot say that somebody else did what it looks at, nor keep it quiet', async () => {
    const saying = (reviewsAgentId: string | null, agentId: string | null = us.seller) =>
      refusal(async (tx) => reviewOf(tx, await work(tx), { agentId, reviewsAgentId }))
    expect(await saying(us.helper)).toMatch(/^task_step_org_id_reviews_step_id/)
    expect(await saying(null)).toBe('task_step_review_says_of_what')
    expect(await saying(us.seller, null)).toBe('task_step_review_says_of_what')
  })

  it('stays with who did it and who looked at it', async () => {
    const stepId = await us.inCompany(work)
    const change = (fields: Partial<typeof taskStep.$inferInsert>) =>
      refusal((tx) => tx.update(taskStep).set(fields).where(eq(taskStep.id, stepId)))
    expect(await change({ agentId: us.helper })).toBe(NOT_ALLOWED)
    expect(await change({ reviewsAgentId: us.helper })).toBe(NOT_ALLOWED)
    expect(await change({ status: 'waiting' })).toBeNull()
  })
})

describe('a task', () => {
  it('keeps what was asked, who asked for it and who pays', async () => {
    const taskId = await us.inCompany((tx) => addTask(tx))
    const change = (fields: Partial<typeof task.$inferInsert>) =>
      refusal((tx) => tx.update(task).set(fields).where(eq(task.id, taskId)))
    const somebody = { type: 'system' as const, id: null, label: 'Otra' }
    expect(await change({ request: 'Otra cosa' })).toBe(NOT_ALLOWED)
    expect(await change({ requestedBy: somebody })).toBe(NOT_ALLOWED)
    expect(await change({ budgetUsd: 1000 })).toBe(NOT_ALLOWED)
    expect(await change({ parentTaskId: taskId })).toBe(NOT_ALLOWED)
    expect(await change({ title: 'Otro título' })).toBeNull()
  })

  it('is closed when it says so, and has only one question open', async () => {
    expect(await refusal((tx) => addTask(tx, { status: 'done' }))).toBe(
      'task_is_closed_with_a_date',
    )
    expect(await refusal((tx) => addTask(tx, { closedAt: new Date() }))).toBe(
      'task_is_closed_with_a_date',
    )
    const twice = await refusal(async (tx) => {
      const taskId = await addTask(tx)
      for (const index of [0, 1]) {
        const stepId = await addStep(tx, { taskId, index, kind: 'plan' })
        const asks = { taskId, stepId, agentId: us.orchestrator, text: '¿De quién es?' }
        await tx.insert(question).values({ ...asks, about: 'responsibility' })
      }
    })
    expect(twice).toBe('question_one_at_a_time')
  })

  it('forgets none of the departments that it has been in, unless the department goes', async () => {
    const [taskId, other] = [await us.inCompany((tx) => addTask(tx)), randomUUID()]
    const departmentsOf = async () => {
      const rows = await us.inCompany((tx) =>
        tx
          .select({ id: taskDepartment.departmentId })
          .from(taskDepartment)
          .where(eq(taskDepartment.taskId, taskId))
          .orderBy(taskDepartment.place),
      )
      return rows.map(({ id }) => id)
    }
    await us.inCompany(async (tx) => {
      await tx.insert(department).values({ id: other, name: 'Almacén', color: '#335577' })
      for (const departmentId of [us.support, other, us.sales]) {
        await tx.insert(taskDepartment).values({ taskId, departmentId })
      }
    })
    const ofIt = eq(taskDepartment.taskId, taskId)
    expect(await refusal((tx) => tx.delete(taskDepartment).where(ofIt))).toBe(NOT_ALLOWED)
    expect(await departmentsOf()).toEqual([us.support, other, us.sales])
    await us.inCompany((tx) => tx.delete(department).where(eq(department.id, other)))
    expect(await departmentsOf()).toEqual([us.support, us.sales])
  })
})

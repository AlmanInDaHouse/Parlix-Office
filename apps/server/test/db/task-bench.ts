import type {
  OrchestratorPlan,
  Review,
  StructuredTurn,
  ToolName,
  WorkResult,
} from '@office/contracts'
import { brisaNorte } from '@office/testkit'
import type { SimulatedAnswer, SimulatedTurn } from '@office/testkit/model'
import { expect } from 'vitest'
import { type OrgTx, openDatabase, openOutside } from '../../src/db/index.ts'
import { createEventHub } from '../../src/events/index.ts'
import type { OrgContext } from '../../src/http/context.ts'
import { openSimulatedModels } from '../../src/modules/agents/model/simulated.ts'
import { createTask, openWorkFlows, readTask } from '../../src/modules/work/index.ts'
import type { ModelPort } from '../../src/ports/model.ts'
import { createSimulatedMail } from '../../src/ports/simulated-mail.ts'
import { openMemoryStorage } from '../../src/ports/storage.ts'
import { seedCompany } from '../../src/seed/demo.ts'
import { seedDemoDocuments } from '../../src/seed/demo-documents.ts'
import { startWorker } from '../../src/worker/index.ts'
import { createTestDatabase } from './harness.ts'
import { personIn, statusOf, stepsOf } from './work.ts'

/** What a turn is, as the model gets it: whose, of which task and for what. */
export interface AskedTurn extends SimulatedTurn {
  taskId: string
  agent: string
  kind: StructuredTurn | 'work'
}
type Answer = (
  turn: AskedTurn,
) => SimulatedAnswer | undefined | Promise<SimulatedAnswer | undefined>

const USD_PER_CALL = 0.001

/** The example company with a worker that does its tasks, and a model that each test can put words into. */
export async function openTaskBench() {
  const test = await createTestDatabase({ flows: true })
  const orgId = brisaNorte.id
  await seedCompany(test.config, test.database, brisaNorte)
  const storage = openMemoryStorage()
  await seedDemoDocuments(test.database, storage)

  const asked: AskedTurn[] = []
  /** Without it, or when it says nothing, the simulated model answers by itself. */
  let answer: Answer = () => undefined
  const simulated = openSimulatedModels({
    usdPerCall: USD_PER_CALL,
    intercept: async (turn) => {
      const one: AskedTurn = {
        ...turn,
        taskId: turn.parts.find(({ kind }) => kind === 'task')?.sourceId ?? '',
        agent: turn.parts.filter(({ kind }) => kind === 'instructions')[1]?.title ?? '',
        kind: turn.output ?? 'work',
      }
      asked.push(one)
      return answer(one)
    },
  })
  const models: ModelPort = {
    ...simulated,
    // Each with its own name, to know afterwards which one it was.
    forRole: (role) => ({ ...simulated.forRole(role), name: `simulado-${role}` }),
  }

  const database = openDatabase(test.config)
  const outside = openOutside(test.config)
  const hub = await createEventHub(test.database)
  const worker = await startWorker({
    config: test.config,
    database,
    outside,
    mail: createSimulatedMail(),
    flows: openWorkFlows({ database, hub, models, storage }),
    askEveryMs: 50,
    checkEveryMs: 600_000,
  })
  const marta = personIn(test.database, 'Marta Quiroga', 'owner')

  return {
    test,
    orgId,
    marta,
    asked,
    inCompany: <T>(run: (tx: OrgTx) => Promise<T>) => test.database.withOrg(orgId, run),
    /** From now on, and until the next one. */
    model(next: Answer) {
      answer = next
    },
    ask: async (text: string, { by = marta, budgetUsd = null as number | null } = {}) =>
      (await createTask(by, { text, budgetUsd })).id,
    turnsOf: (taskId: string, kind?: AskedTurn['kind']) =>
      asked.filter((turn) => turn.taskId === taskId && (kind === undefined || turn.kind === kind)),
    async until(taskId: string, status: string) {
      await expect.poll(() => statusOf(test.database, orgId, taskId)).toBe(status)
      return readTask(marta, taskId)
    },
    kindsOf: async (taskId: string) =>
      (await stepsOf(test.database, orgId, taskId)).map(({ kind, status }) => `${kind} ${status}`),
    read: (taskId: string, by: OrgContext = marta) => readTask(by, taskId),
    async close() {
      await worker.close()
      await hub.close()
      await Promise.all([database.close(), outside.close()])
      await test.destroy()
    },
  }
}
export type TaskBench = Awaited<ReturnType<typeof openTaskBench>>

const data = (value: unknown): SimulatedAnswer => ({ kind: 'data', data: value })
export const says = (text: string): SimulatedAnswer => ({ kind: 'text', text })
export const uses = (tool: ToolName, input: unknown): SimulatedAnswer => ({
  kind: 'tools',
  calls: [{ tool, input }],
})
export const finishes = (summary: string, missing: string[] = []): SimulatedAnswer => ({
  kind: 'tools',
  calls: [{ tool: 'work.finish', input: { summary, missing } satisfies WorkResult }],
})
export const reviews = (...problems: string[]) =>
  data({ ok: problems.length === 0, problems } satisfies Review)
export const plans = (plan: Partial<OrchestratorPlan>) =>
  data({
    title: 'Encargo',
    summary: 'Lo que se pide.',
    decision: 'work',
    steps: [],
    handoffTo: null,
    question: null,
    closeReason: null,
    ...plan,
  } satisfies OrchestratorPlan)
/** One step for each of these agents, in order. */
export const plansFor = (...agentIds: string[]) =>
  plans({
    steps: agentIds.map((agentId, index) => ({
      agentId,
      title: `Parte ${index + 1}`,
      instruction: `Haz la parte ${index + 1}.`,
    })),
  })
export const textsOf = ({ parts }: SimulatedTurn, kind: string) =>
  parts.filter((part) => part.kind === kind).map(({ text }) => text)

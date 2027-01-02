import type {
  OrchestratorPlan,
  Review,
  StructuredTurn,
  ToolName,
  WorkResult,
} from '@office/contracts'
import { brisaNorte } from '@office/testkit'
import type { SimulatedAnswer, SimulatedTurn } from '@office/testkit/model'
import { wrapLanguageModel } from 'ai'
import { expect } from 'vitest'
import { type OrgTx, openDatabase, openOutside } from '../../src/db/index.ts'
import { createEventHub } from '../../src/events/index.ts'
import type { OrgContext } from '../../src/http/context.ts'
import { openSimulatedModels } from '../../src/modules/agents/model/simulated.ts'
import {
  holdStopped,
  type OutsideTools,
  openActionFlow,
} from '../../src/modules/approvals/index.ts'
import { leavingMail, openReception } from '../../src/modules/comms/index.ts'
import {
  createTask,
  mailFacts,
  openWatcher,
  openWorkFlows,
  readTask,
  tasksOfActions,
  tasksOfMail,
} from '../../src/modules/work/index.ts'
import type { InboxPort } from '../../src/ports/inbox.ts'
import type { ModelPort } from '../../src/ports/model.ts'
import { createSimulatedMail } from '../../src/ports/simulated-mail.ts'
import { openMemoryStorage } from '../../src/ports/storage.ts'
import { seedCompany } from '../../src/seed/demo.ts'
import { seedDemoDocuments } from '../../src/seed/demo-documents.ts'
import { startWorker, type Worker } from '../../src/worker/index.ts'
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

export const USD_PER_CALL = 0.001

/** The example company with a worker that does its tasks, and a model that each test can put words into. */
export async function openTaskBench({
  waitsMs,
  outside: outsideTools = {},
  inbox,
}: {
  waitsMs?: readonly number[]
  outside?: OutsideTools
  /** Where its clients write. Without it, nobody looks. */
  inbox?: InboxPort
} = {}) {
  const test = await createTestDatabase({ flows: true })
  const orgId = brisaNorte.id
  await seedCompany(test.config, test.database, brisaNorte)
  const storage = openMemoryStorage()
  await seedDemoDocuments(test.database, storage)

  const asked: AskedTurn[] = []
  /** Without it, or when it says nothing, the simulated model answers by itself. */
  let answer: Answer = () => undefined
  let timeoutMs: number | null = null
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
    forRole: (role) => {
      const { model, ...rest } = simulated.forRole(role)
      return {
        ...rest,
        name: `simulado-${role}`,
        timeoutMs: timeoutMs ?? rest.timeoutMs,
        // Cut as a request is: at once, whatever whoever answers is doing.
        model: wrapLanguageModel({
          model,
          middleware: {
            specificationVersion: 'v4',
            wrapGenerate: ({ doGenerate, params }) =>
              Promise.race([doGenerate(), untilCut(params.abortSignal)]),
          },
        }),
      }
    },
  }

  /** One and the same for every worker: what has left is not forgotten when one dies. */
  const mail = createSimulatedMail()
  const database = openDatabase(test.config)
  const outside = openOutside(test.config)
  const hub = await createEventHub(test.database)
  /** How far ahead of the real one the clock of everybody goes. */
  let ahead = 0
  const now = () => new Date(Date.now() + ahead)
  let worker: Worker | null = null
  const startWorking = async () => {
    const { listCompanies } = outside
    const reception = inbox && openReception({ database, listCompanies, inbox, tasks: tasksOfMail })
    worker = await startWorker({
      config: test.config,
      database,
      outside,
      mail,
      hold: holdStopped,
      // What the tests of the gate send says to be of no mail, and ours does not let that go.
      ...(reception && { leaving: leavingMail(mailFacts) }),
      rounds: reception ? [{ name: 'mirar el correo', everyMs: 25, look: reception.look }] : [],
      flows: [
        ...openWorkFlows({
          database,
          hub,
          models,
          storage,
          outside: outsideTools,
          now,
          beatMs: 25,
          ...(waitsMs && { waitsMs }),
        }),
        openActionFlow({ outside: outsideTools, tasks: tasksOfActions, now }),
      ],
      askEveryMs: 50,
      checkEveryMs: 600_000,
      // Whatever a test holds back does not end by itself.
      graceMs: 100,
    })
  }
  const stopWorking = async () => {
    await worker?.close()
    worker = null
  }
  await startWorking()
  const marta = personIn(test.database, 'Marta Quiroga', 'owner')

  return {
    test,
    storage,
    orgId,
    marta,
    mail,
    asked,
    inCompany: <T>(run: (tx: OrgTx) => Promise<T>) => test.database.withOrg(orgId, run),
    /** From now on, and until the next one. */
    model(next: Answer) {
      answer = next
    },
    /** What it says now, for whoever wants to make it wait and no more. */
    currentModel: () => answer,
    /** How long each call may take from now on; with null, as long as always. */
    timeout(ms: number | null) {
      timeoutMs = ms
    },
    ask: async (text: string, { by = marta, budgetUsd = null as number | null } = {}) =>
      (await createTask(by, { text, budgetUsd })).id,
    turnsOf: (taskId: string, kind?: AskedTurn['kind']) =>
      asked.filter((turn) => turn.taskId === taskId && (kind === undefined || turn.kind === kind)),
    async until(taskId: string, status: string) {
      await expect.poll(() => statusOf(test.database, orgId, taskId)).toBe(status)
      return readTask(marta, taskId)
    },
    /** Time goes by, for whoever works and for whoever looks after them. */
    pass(ms: number) {
      ahead += ms
    },
    now,
    /** Somebody who looks after what everybody is doing, with what they have seen so far. */
    watcher: () =>
      openWatcher({ database: test.database, listCompanies: outside.listCompanies, now }),
    /** As when its process dies: what it was doing is left half way. */
    stopWorking,
    startWorking,
    kindsOf: async (taskId: string) =>
      (await stepsOf(test.database, orgId, taskId)).map(({ kind, status }) => `${kind} ${status}`),
    read: (taskId: string, by: OrgContext = marta) => readTask(by, taskId),
    async close() {
      await stopWorking()
      await hub.close()
      await Promise.all([database.close(), outside.close()])
      await test.destroy()
    },
  }
}
export type TaskBench = Awaited<ReturnType<typeof openTaskBench>>

const untilCut = (signal: AbortSignal | undefined) =>
  new Promise<never>((_, reject) => {
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
  })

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

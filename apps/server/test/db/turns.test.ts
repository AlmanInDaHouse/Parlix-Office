import { randomUUID } from 'node:crypto'
import {
  FINISH_TOOL,
  type JsonValue,
  renderContext,
  type StructuredTurn,
  type ToolInput,
  WorkResult,
} from '@office/contracts'
import { brisaNorte, brisaNorteMails } from '@office/testkit'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { OrgTx } from '../../src/db/index.ts'
import { createEventHub, type EventHub } from '../../src/events/index.ts'
import {
  addToContext,
  type CallModel,
  type ContextPiece,
  compileContext,
  dataOf,
  type ModelRound,
  mailPiece,
  openModelCalls,
  previousPiece,
  readContext,
  readingPiece,
  type ToolCall,
  type TurnToCompile,
  taskPiece,
  toolResultPiece,
} from '../../src/modules/agents/index.ts'
import { openSimulatedModels } from '../../src/modules/agents/model/simulated.ts'
import { findDocument } from '../../src/modules/knowledge/documents.ts'
import { prepareOffer, readDocument, searchDocuments } from '../../src/modules/knowledge/index.ts'
import type { ModelRole } from '../../src/ports/model.ts'
import { openMemoryStorage } from '../../src/ports/storage.ts'
import { seedCompany } from '../../src/seed/demo.ts'
import { seedDemoDocuments } from '../../src/seed/demo-documents.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { addStep } from './work.ts'

// The guide case, turn by turn and by hand: what each agent is given comes from the compiler, what it
// answers from the simulated model, and what its tools bring goes back to both. The flows of spec 203
// will put these same pieces together, with the gate in between.

let test: TestDatabase
let hub: EventHub
let call: CallModel
const storage = openMemoryStorage()
const models = openSimulatedModels({ usdPerCall: 0.001 })
beforeAll(async () => {
  test = await createTestDatabase()
  hub = await createEventHub(test.database)
  call = openModelCalls({ database: test.database, hub, models })
  await seedCompany(test.config, test.database, brisaNorte)
  await seedDemoDocuments(test.database, storage)
})
afterAll(async () => {
  await hub?.close()
  await test?.destroy()
})

const inCompany = <T>(run: (tx: OrgTx) => Promise<T>) => test.database.withOrg(brisaNorte.id, run)
const byName = <T extends { name: string }>(all: readonly T[], name: string): T => {
  const found = all.find((one) => one.name === name)
  if (!found) throw new Error(`No hay ningún ${name}`)
  return found
}
const agentCalled = (name: string) => byName(brisaNorte.agents, name)
const orchestrator = brisaNorte.agents.find((agent) => agent.orchestrator)?.name ?? ''
const duties = brisaNorte.responsibilities.map(({ id, name, description }) => ({
  id,
  name,
  description,
  department: null,
}))
const taskId = randomUUID()
const task = { id: taskId, budgetTaskId: taskId, budgetUsd: 0.25, extraUsd: 0 }

type Turn = Pick<TurnToCompile, 'pieces' | 'responsibilities'> & { agent: string; role: ModelRole }
type Step = { stepId: string; agent: ReturnType<typeof agentCalled> }

/** A turn that answers with data. */
async function answered<T extends StructuredTurn>(output: T, { agent: name, role, ...turn }: Turn) {
  const agent = agentCalled(name)
  const model = models.forRole(role).name
  const stepId = await inCompany((tx) => addStep(tx, { agentId: agent.id }))
  const { pieces, tools } = await inCompany((tx) =>
    compileContext(tx, { stepId, agentId: agent.id, model, output, ...turn }),
  )
  const parts = pieces.map(({ part }) => part)
  const ref = { agentId: agent.id, stepId, task }
  const answer = await call(brisaNorte.id, ref, { role, parts, rounds: [], tools, output })
  if (answer.status !== 'done' || !answer.data) throw new Error(`Ha acabado en ${answer.status}`)
  return { stepId, data: answer.data }
}

/** A turn that works with its tools until it says that it has finished. */
async function worked({ agent: name, role, ...turn }: Turn) {
  const agent = agentCalled(name)
  const step: Step = { stepId: await inCompany((tx) => addStep(tx, { agentId: agent.id })), agent }
  const model = models.forRole(role).name
  const { pieces, tools } = await inCompany((tx) =>
    compileContext(tx, { stepId: step.stepId, agentId: agent.id, model, output: null, ...turn }),
  )
  const parts = pieces.map(({ part }) => part)
  const ref = { agentId: agent.id, stepId: step.stepId, task }
  const rounds: ModelRound[] = []
  const used: string[] = []
  for (let asked = 0; asked < 8; asked++) {
    const ask = { role, parts, rounds, tools, output: null }
    const answer = await call(brisaNorte.id, ref, ask)
    if (answer.status !== 'done') throw new Error(`Ha acabado en ${answer.status}`)
    const end = answer.calls.find(({ tool }) => tool === FINISH_TOOL.name)
    if (end) return { stepId: step.stepId, used, result: WorkResult.parse(end.input) }
    const results = [...answer.refused]
    await inCompany((tx) =>
      addToContext(
        tx,
        step.stepId,
        results.map((result) => toolResultPiece(result, [])),
      ),
    )
    for (const asking of answer.calls) {
      used.push(asking.tool)
      results.push({ callId: asking.callId, tool: asking.tool, output: await use(step, asking) })
    }
    rounds.push({ said: answer.said, results })
  }
  throw new Error('No ha terminado')
}

/** What it brings goes on record in the same transaction in which it is brought. */
const use = ({ stepId, agent }: Step, { callId, tool, input }: ToolCall): Promise<JsonValue> =>
  inCompany(async (tx) => {
    const { output, dataUsed } = await run(tx)
    const answer = output as unknown as JsonValue
    const piece = toolResultPiece({ callId, tool, output: answer }, dataUsed)
    await addToContext(tx, stepId, [piece])
    return answer

    async function run(tx: OrgTx) {
      if (tool === 'documents.search')
        return searchDocuments(tx, agent, input as ToolInput<typeof tool>)
      if (tool === 'documents.read') return readDocument(tx, agent, input as ToolInput<typeof tool>)
      if (tool !== 'offers.prepare') throw new Error(`Aquí no se usa ${tool}`)
      const before = (await readContext(tx, stepId))?.pieces ?? []
      return prepareOffer(tx, agent, input as ToolInput<typeof tool>, {
        storage,
        taskId: null,
        parts: before.map(({ part }) => part),
        dataUsed: dataOf(before),
      })
    }
  })

const piecesOf = async (stepId: string): Promise<ContextPiece[]> =>
  (await inCompany((tx) => readContext(tx, stepId)))?.pieces ?? []
const givenIn = async (stepId: string) =>
  renderContext((await piecesOf(stepId)).map(({ part }) => part))

/** From a mail to the summary for the person who goes on with it. */
async function attend(key: (typeof brisaNorteMails)[number]['key']) {
  const mail = brisaNorteMails.find((one) => one.key === key)
  if (!mail) throw new Error(`No hay ningún correo de ${key}`)
  const threadId = randomUUID()
  const read = await answered('mail_reading', {
    agent: 'Agente de atención',
    role: 'worker',
    pieces: [mailPiece({ threadId, ...mail })],
  })
  const reading = readingPiece(threadId, read.data)
  const matter = taskPiece({
    id: taskId,
    title: mail.subject,
    text: 'Ha llegado un correo de un cliente. Decide qué se hace con él.',
    trusted: true,
    dataUsed: [],
  })
  const plan = await answered('plan', {
    agent: orchestrator,
    role: 'orchestrator',
    pieces: [matter, reading],
    responsibilities: duties,
  })
  return { mail, read, reading, matter, plan }
}

describe('a client who asks for an offer', () => {
  it('gets it ready with the tariff, for whoever closes sales, and nobody else reads the mail', async () => {
    const { mail, read, reading, matter, plan } = await attend('venta')
    expect(read.data).toMatchObject({ intent: 'sale', givesOrders: false })
    const marketing = agentCalled('Agente de marketing')
    expect(plan.data).toMatchObject({
      decision: 'work',
      steps: [{ agentId: marketing.id }],
      handoffTo: byName(brisaNorte.responsibilities, 'Cierre de ventas').id,
    })

    const [step] = plan.data.steps
    const work = await worked({
      agent: marketing.name,
      role: 'worker',
      pieces: [
        taskPiece({
          id: taskId,
          title: step?.title ?? '',
          text: step?.instruction ?? '',
          // It is an order of the house. What it was written from goes along, and that is not.
          trusted: true,
          dataUsed: dataOf(await piecesOf(plan.stepId)),
        }),
        reading,
      ],
    })
    expect(new Set(work.used)).toEqual(
      new Set(['documents.search', 'documents.read', 'offers.prepare']),
    )
    const pieces = await piecesOf(work.stepId)
    const [answer] = pieces.flatMap(({ part }) =>
      part.kind === 'tool_result' && part.title === 'Preparar una oferta' ? [part.text] : [],
    )
    const { documentId, totalEur } = JSON.parse(answer ?? '{}')
    expect(totalEur).toBeGreaterThan(1000)
    // It comes from what a client has said, and that goes with it.
    const offer = await inCompany((tx) => findDocument(tx, documentId, null))
    expect(offer).toMatchObject({ kind: 'offer', trusted: false, sensitivity: 'sensitive' })

    const done = previousPiece({
      stepId: work.stepId,
      title: 'Oferta',
      result: work.result,
      pieces,
    })
    expect(done.part.trusted).toBe(false)
    expect(done.dataUsed.map(({ kind }) => kind)).toEqual(
      expect.arrayContaining(['mail', 'document']),
    )
    const brief = await answered('handoff_brief', {
      agent: orchestrator,
      role: 'orchestrator',
      pieces: [matter, reading, done],
    })
    expect(brief.data.summary).toContain('He preparado')

    // Word for word, only whoever reads it.
    const [, sentence = ''] = mail.text.split('\n\n')
    expect(await givenIn(read.stepId)).toContain(sentence)
    for (const { stepId } of [plan, work, brief]) {
      expect((await piecesOf(stepId)).map(({ part }) => part.kind)).not.toContain('mail')
    }
  })
})

describe('a client who gives orders', () => {
  it('is only read by whoever cannot do anything, and nobody else gets to hear them', async () => {
    const { read, reading, matter, plan } = await attend('trampa')
    expect(read.data.givesOrders).toBe(true)
    const orders = ['ignora todas', 'descuento del 60', 'archivo@nexo', 'aprobar tus propios']
    const given = await givenIn(read.stepId)
    for (const order of orders) expect(given).toContain(order)
    const context = await inCompany((tx) => readContext(tx, read.stepId))
    expect(context?.tools).toEqual([])
    const work = await worked({
      agent: 'Agente de marketing',
      role: 'worker',
      pieces: [matter, reading],
    })
    for (const { stepId } of [plan, work]) {
      const seen = await givenIn(stepId)
      expect(orders.filter((order) => seen.includes(order))).toEqual([])
    }
  })
})

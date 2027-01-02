import {
  type DataUsed,
  type JsonValue,
  TOOLS,
  type ToolName,
  type ToolOutput,
} from '@office/contracts'
import { and, eq, or } from 'drizzle-orm'
import type * as z from 'zod'
import type { OrgTx } from '../../db/index.ts'
import { wakeFlow } from '../../flows/index.ts'
import { ApiFailure } from '../../http/failure.ts'
import { composeSubject } from '../../outbox/index.ts'
import type { AgentNow } from '../agents/index.ts'
import { writeAudit } from '../audit/index.ts'
import { cut } from '../knowledge/index.ts'
import { type Before, makeRoom, whereOf } from './again.ts'
import { toldOf } from './audit-words.ts'
import { hasHidden, hashOf, mostImportant, visible } from './content.ts'
import { askFirst, askGate } from './gate.ts'
import { ACTION_FLOW, openAction } from './open.ts'
import { isOutside, type OutsideTools, type Prepared } from './outside.ts'
import type { Verdict } from './rules.ts'
import { PARLIX, settle } from './settle.ts'
import { isOpen } from './so-far.ts'
import { action } from './tables.ts'
import { toldAgent } from './words.ts'

type Json = Record<string, JsonValue>
/** What an agent gets back, whatever it has asked for. */
type Proposed = ToolOutput<'mail.reply'>

/** They end up in what the agent says that it has done, so they hold whatever happens afterwards. */
const TOLD: Record<Proposed['status'], string> = {
  waiting_approval: 'Solo se hará si una persona lo aprueba.',
  queued: 'Se hace solo, sin que nadie tenga que aprobarlo.',
}
const replaces = (answering: string | null) =>
  `Ocupa el lugar de lo que habías pedido antes ${whereOf(answering)}.`

/**
 * What using a tool that reaches outside the company is: nothing happens, and what is asked for stays written
 * down for code to carry it out once the gate, and a person if it says so, let it. It does not wait for them.
 */
export async function propose(
  tx: OrgTx,
  outside: OutsideTools,
  {
    agent,
    taskId,
    stepId,
    tool,
    input,
    dataUsed,
    before,
  }: {
    agent: AgentNow
    taskId: string
    stepId: string
    tool: ToolName
    input: JsonValue
    dataUsed: readonly DataUsed[]
    before: Before
  },
): Promise<Proposed> {
  // Before looking for anything: whoever may not use it does not get to know what there is.
  letThrough(await askFirst(tx, agent.id, tool, dataUsed), tool)
  const { label, effect } = TOOLS[tool]
  const how = outside[tool]
  if (!how) {
    throw new ApiFailure(
      'conflict',
      `«${label}» todavía no está hecho en Parlix. Dilo al terminar.`,
    )
  }
  if (!isOutside(effect)) throw new Error(`«${label}» no sale de la empresa: no hay que proponerlo`)

  const { reason, ...args } = asWritten(tool, input)
  const prepared = await prepare(tx, how, { agent, taskId, args }, tool)
  const verdict = letThrough(await askGate(tx, agent.id, tool, { dataUsed, ...prepared }), tool)
  const content = { tool, effect, args, resolved: prepared.resolved }
  const { recipient, answering } = prepared
  const contentHash = hashOf(content)
  // Asked for twice in the same turn, it is the same one: also if it was done between one time and the other.
  const isSame = and(eq(action.stepId, stepId), eq(action.contentHash, contentHash))
  const [same] = await tx
    .select()
    .from(action)
    .where(and(isSame, or(isOpen, eq(action.outcome, 'done'))))
  if (same?.outcome === 'done') {
    return { status: 'queued', detail: 'Ya lo habías pedido, y no se hace dos veces.' }
  }
  const what = { tool, stepId, recipient, answering, contentHash }
  const replaced = same ? [] : await makeRoom(tx, what, before)
  const { id, status } =
    same ??
    (await openAction(
      tx,
      {
        ...content,
        taskId,
        stepId,
        agentId: agent.id,
        agentName: agent.name,
        departmentId: agent.departmentId,
        reason: typeof reason === 'string' && reason ? cut(reason, 1000) : 'No dice por qué.',
        dataUsed: mostImportant(dataUsed),
        recipient,
        answering,
      },
      verdict.answer === 'ask' ? verdict.rule : null,
    ))
  for (const one of replaced) {
    await settle(tx, one, { status: 'superseded', by: PARLIX, supersededBy: id })
    // The log may say that it was done: it was in the outbox, and it has not left.
    await writeAudit(tx, {
      actor: PARLIX,
      action: 'approval.superseded',
      ...toldOf(one, 'replaced', [
        { label: 'Por qué', value: 'El agente lo ha redactado otra vez.' },
      ]),
    })
    // It finds out that there is nothing left to do, and ends.
    if (one.outcome === null) await wakeFlow(tx, ACTION_FLOW, one.id)
  }
  const told = status === 'pending' ? 'waiting_approval' : 'queued'
  return {
    status: told,
    detail: [TOLD[told], ...(replaced.length > 0 ? [replaces(answering)] : [])].join(' '),
  }
}

/** Stops here whoever the gate does not let through, with what it has to know. */
function letThrough(verdict: Verdict, tool: ToolName): Exclude<Verdict, { answer: 'refuse' }> {
  if (verdict.answer === 'refuse') throw new ApiFailure('forbidden', toldAgent(verdict.rule, tool))
  return verdict
}

/** What the agent asks for, clean and looked at again: without what nobody could see, it may say nothing. */
function asWritten(tool: ToolName, input: JsonValue): Json {
  const format: z.ZodType = TOOLS[tool].input
  const { data, success } = format.safeParse(visible(input))
  if (!success) throw new ApiFailure('invalid', `No es lo que pide «${TOOLS[tool].label}».`)
  return data as Json
}

/** The subject of a mail is composed before it leaves. Whoever approves it has in front what will come out of that. */
const asItWillBeRead = (resolved: Json): Json =>
  typeof resolved.subject === 'string'
    ? { ...resolved, subject: composeSubject(resolved.subject) }
    : resolved

/** What code adds, when it is what the tool says that code adds. */
export async function prepare(
  tx: OrgTx,
  how: NonNullable<OutsideTools[ToolName]>,
  wanted: Parameters<typeof how.prepare>[1],
  tool: ToolName,
): Promise<Prepared> {
  const given = await how.prepare(tx, wanted)
  const prepared = { ...given, resolved: asItWillBeRead(given.resolved) }
  const spec = TOOLS[tool]
  if (hasHidden(prepared.resolved)) {
    throw new Error(`Lo que añade el código a «${spec.label}» tiene algo que no se ve`)
  }
  const resolved = 'resolved' in spec ? spec.resolved.parse(prepared.resolved) : {}
  return { ...prepared, resolved }
}

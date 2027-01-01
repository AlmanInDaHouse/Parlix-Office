import {
  type DataUsed,
  type JsonValue,
  TOOLS,
  type ToolName,
  type ToolOutput,
} from '@office/contracts'
import { and, eq } from 'drizzle-orm'
import type * as z from 'zod'
import type { OrgTx } from '../../db/index.ts'
import { ApiFailure } from '../../http/failure.ts'
import type { AgentNow } from '../agents/index.ts'
import { cut } from '../knowledge/index.ts'
import { hasHidden, hashOf, mostImportant, visible } from './content.ts'
import { askFirst, askGate } from './gate.ts'
import { openAction } from './open.ts'
import { isOutside, type OutsideTools, type Prepared } from './outside.ts'
import type { Verdict } from './rules.ts'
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
  }: {
    agent: AgentNow
    taskId: string
    stepId: string
    tool: ToolName
    input: JsonValue
    dataUsed: readonly DataUsed[]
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
  // Asked for twice in the same turn, it is the same one.
  const isSame = and(eq(action.stepId, stepId), eq(action.contentHash, hashOf(content)), isOpen)
  const [same] = await tx.select().from(action).where(isSame)
  const { status } =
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
        recipient: prepared.recipient,
      },
      verdict.answer === 'ask' ? verdict.rule : null,
    ))
  const told = status === 'pending' ? 'waiting_approval' : 'queued'
  return { status: told, detail: TOLD[told] }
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

/** What code adds, when it is what the tool says that code adds. */
export async function prepare(
  tx: OrgTx,
  how: NonNullable<OutsideTools[ToolName]>,
  wanted: Parameters<typeof how.prepare>[1],
  tool: ToolName,
): Promise<Prepared> {
  const prepared = await how.prepare(tx, wanted)
  const spec = TOOLS[tool]
  if (hasHidden(prepared.resolved)) {
    throw new Error(`Lo que añade el código a «${spec.label}» tiene algo que no se ve`)
  }
  const resolved = 'resolved' in spec ? spec.resolved.parse(prepared.resolved) : {}
  return { ...prepared, resolved }
}

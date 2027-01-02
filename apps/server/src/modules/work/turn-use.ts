import { and, eq } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { addToContext, type ContextPiece, isHalted, toolResultPiece } from '../agents/index.ts'
import { taskRound } from './tables.ts'
import { useTool } from './tools.ts'
import { goOn, holdTurn, type Next, pendingCall, type TurnDependencies } from './turn-step.ts'

// Using what an agent has asked for.

/** One at a time, each with what it leaves behind: repeating it is not doing it twice. */
export async function use(
  tx: OrgTx,
  turnId: string,
  { storage, outside, now }: TurnDependencies,
): Promise<Next> {
  const turn = await holdTurn(tx, turnId, now())
  if (!turn) return { do: 'end' }
  const { held, step } = turn
  if (await isHalted(tx, step.agentId ?? '')) return { do: 'wait' }
  const pending = await pendingCall(tx, step.id)
  if (!pending) return goOn(tx, step)
  const { round, call } = pending
  const { result, dataUsed } = await useTool(tx, { held, step, storage, outside }, call)
  const piece: ContextPiece = toolResultPiece(result, dataUsed)
  await addToContext(tx, step.id, [piece])
  await tx
    .update(taskRound)
    .set({ results: [...round.results, result] })
    .where(and(eq(taskRound.stepId, step.id), eq(taskRound.number, round.number)))
  return goOn(tx, step)
}

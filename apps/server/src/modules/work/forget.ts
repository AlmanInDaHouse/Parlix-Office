import { randomUUID } from 'node:crypto'
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { startFlow, wakeFlow } from '../../flows/index.ts'
import { addToContext, correctionPiece, eraseFromContext, stepsAbout } from '../agents/index.ts'
import { TURN_FLOW } from './flows.ts'
import { show } from './show.ts'
import { changeStep, holdTasks, lockTasks, PARLIX } from './steps.ts'
import { task, taskRound, taskStep } from './tables.ts'
import { documentIn } from './turn-answer.ts'

/** So that it goes on from where it was, and not as if it had done nothing. */
const FORGOTTEN = correctionPiece(
  'Se ha borrado una ficha',
  'Han borrado la ficha de una persona, y con ella todo lo que tenías delante que hablaba de ella. Sigue sin eso. Si te hace falta, búscalo otra vez: puede que ahora sea cosa de otra persona. Lo que ya has hecho está en los resultados de tus herramientas, y no hay que repetirlo.',
)

/**
 * For whoever deletes the record of a person, in the same transaction and once it is not there: what agents had
 * looked up in it is erased. By then nobody is looking them up, because whoever was has ended, and from then on
 * they are not found: see `findInDirectory`.
 *
 * It takes tasks, agents, events and flows, in that order, so it goes before anything that other people take
 * after those.
 */
export async function forgetPerson(tx: OrgTx, personId: string): Promise<void> {
  const about = await stepsAbout(tx, personId)
  if (about.length === 0) return
  // What one task has in front gets to the one that it came out of and to those that come out of it. With all of
  // them in hand nobody is copying what is about to be erased.
  const roots = await tx
    .selectDistinct({ id: sql<string>`coalesce(${task.parentTaskId}, ${task.id})` })
    .from(taskStep)
    .innerJoin(task, eq(task.id, taskStep.taskId))
    .where(inArray(taskStep.id, about))
  const rootIds = roots.map(({ id }) => id)
  const ids = [
    ...(await lockTasks(tx, inArray(task.id, rootIds))),
    ...(await lockTasks(tx, inArray(task.parentTaskId, rootIds))),
  ]
  const erased = new Set(await eraseFromContext(tx, personId))

  const turns: { before: string; turnId: string; agentId: string }[] = []
  const all = await holdTasks(tx, ids)
  for (const held of all) {
    held.by = PARLIX
    for (const step of held.steps) {
      if (step.finishedAt || !erased.has(step.id)) continue
      await forgetRounds(tx, step.id)
      await addToContext(tx, step.id, [FORGOTTEN])
      if (!step.turnId) continue
      const turnId = randomUUID()
      await changeStep(tx, held, step, { turnId, status: 'waiting', late: false, deadlineAt: null })
      turns.push({ before: step.turnId, turnId, agentId: step.agentId ?? '' })
    }
  }
  for (const held of all) if (held.hasMoved) await show(tx, held)
  // Another one goes on with each, as when somebody resumes a task. What the one that there was had asked the
  // model, or is waiting for, was written with the record in front: it finds out that it is not up to it any
  // more, and ends, and with it goes what it remembered.
  for (const { before } of turns) await wakeFlow(tx, TURN_FLOW, before)
  for (const { turnId, agentId } of turns) {
    await startFlow(tx, TURN_FLOW, turnId, { queue: agentId })
  }
}

/**
 * What a turn had said and asked for may repeat the record in its own words, and nobody can tell. So none of it
 * goes to the model again, nor is what had not been done yet done. That it had got so far, and what it has made,
 * is still true.
 */
async function forgetRounds(tx: OrgTx, stepId: string) {
  const rounds = await tx.select().from(taskRound).where(eq(taskRound.stepId, stepId))
  for (const { number, results } of rounds) {
    await tx
      .update(taskRound)
      .set({
        said: [],
        calls: [],
        results: results.filter((result) => documentIn(result).length > 0),
      })
      .where(and(eq(taskRound.stepId, stepId), eq(taskRound.number, number)))
  }
}

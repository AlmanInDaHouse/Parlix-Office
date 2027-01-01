import type { OrgTx } from '../../db/index.ts'
import type { Flow } from '../../flows/index.ts'
import { compileContext, hasContext, isHalted, type ModelAnswer } from '../agents/index.ts'
import { A_DAY_S, TURN_FLOW } from './flows.ts'
import { piecesFor } from './pieces.ts'
import { show } from './show.ts'
import { changeStep, passThrough } from './steps.ts'
import { takeIn } from './turn-answer.ts'
import { ask } from './turn-ask.ts'
import {
  deadlineOf,
  endTurn,
  goOn,
  holdTurn,
  type Next,
  roleOf,
  type TurnDependencies,
} from './turn-step.ts'
import { use } from './turn-use.ts'

/**
 * What an agent does of a task without letting go of it: it is given what it needs, the model is asked, what it
 * asks for is used and it is asked again, until it finishes. Each answer is saved before anything is done with
 * it, so that nobody pays twice for the same one: neither after a restart nor in another flow.
 *
 * Its queue is the one of its agent, so it cannot wait there for a person, who may take days: it leaves the
 * step written down, and whoever resumes it starts another flow.
 */
export const openTurnFlow = (dependencies: TurnDependencies): Flow => ({
  ...TURN_FLOW,
  async run(flow, turnId) {
    const look = () => flow.withOrg('begin or go on', (tx) => begin(tx, turnId, dependencies))
    let next: Next = await look()
    while (next.do !== 'end') {
      if (next.do === 'wait') {
        await flow.waitForWake(A_DAY_S)
        next = await look()
      } else if (next.do === 'ask') {
        const { stepId } = next
        const answer = await flow.step<unknown>('ask the model', (signal) =>
          ask(flow.orgId, { turnId, stepId }, signal, dependencies),
        )
        next = await flow.withOrg('take in the answer', (tx) =>
          takeIn(tx, turnId, answer as ModelAnswer | null, dependencies),
        )
      } else {
        next = await flow.withOrg('use a tool', (tx) => use(tx, turnId, dependencies))
      }
    }
  },
})

async function begin(tx: OrgTx, turnId: string, { models, now }: TurnDependencies): Promise<Next> {
  const turn = await holdTurn(tx, turnId, now())
  if (!turn) return { do: 'end' }
  const { held, step } = turn
  const agentId = step.agentId ?? ''
  if (!held.agents.has(agentId)) {
    return endTurn(tx, held, step, { status: 'failed', summary: 'Ese agente ya no existe.' }, now())
  }
  if (await isHalted(tx, agentId)) return { do: 'wait' }
  if (!(await hasContext(tx, [step.id])).has(step.id)) {
    // It may have been moved since it was handed out to it, and what it is given is what it can read from there.
    await passThrough(tx, held.row.id, held.agents.get(agentId)?.departmentId)
    await compileContext(tx, {
      stepId: step.id,
      agentId,
      model: models.forRole(roleOf(step)).name,
      ...(await piecesFor(tx, held, step)),
    })
  }
  // Also when it comes back from having been stopped: that time was not its own.
  await changeStep(tx, held, step, {
    status: 'started',
    startedAt: step.startedAt ?? now(),
    summary: null,
    late: false,
    deadlineAt: deadlineOf(step, now()),
  })
  await show(tx, held)
  return goOn(tx, step)
}

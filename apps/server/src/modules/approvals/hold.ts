import { eq } from 'drizzle-orm'
import type { Hold } from '../../outbox/index.ts'
import { outbox } from '../../outbox/tables.ts'
import { isHalted, isPlaceHalted, readHeartbeats } from '../agents/index.ts'
import { findAction } from './settle.ts'

/**
 * For the worker: what comes from an action does not leave if nobody has let it, whoever left it in the outbox. Nor
 * while its agent is stopped, however late somebody stopped it. Whoever lets it go wakes the outbox: see
 * `resumeActions`. An agent that is not there any more will never be let go, so what it had asked for stays where it
 * is until a person says that it leaves, and then it only waits for what is stopped where that agent was.
 */
export const holdStopped: Hold = async (tx, { id, actionId }) => {
  // An invitation, or something else that a person sends.
  if (actionId === null) return null
  const row = await findAction(tx, actionId)
  if (!row) throw new Error('El envío dice que viene de una acción que no está')
  // The flow says that it is done in the transaction that leaves it here, and the database does not let it say so of
  // one that neither a person nor the gate has let.
  if (row.outcome !== 'done') return 'Nadie ha dado permiso para enviarlo.'
  if (!(await isHalted(tx, row.agentId))) return null
  // Without taking anybody: with a mail in its hands, it would be in the way of whoever is taking it back.
  const isHere = (await readHeartbeats(tx)).has(row.agentId)
  if (isHere) return 'El agente está parado.'
  const [mail] = await tx
    .select({ insisted: outbox.insisted })
    .from(outbox)
    .where(eq(outbox.id, id))
  if (!mail?.insisted) return 'El agente que lo pidió ya no existe.'
  return (await isPlaceHalted(tx, row.departmentId)) ? 'Lo retiene una parada.' : null
}

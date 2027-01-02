import { and, eq, isNull } from 'drizzle-orm'
import { readPolicies } from '../agents/index.ts'
import { answersOf, withdrawActions } from '../approvals/index.ts'
import type { TasksOfMail } from '../comms/index.ts'
import { wakeTask } from './advance.ts'
import { openTask } from './open.ts'
import { show } from './show.ts'
import { holdTask, PARLIX, passThrough } from './steps.ts'
import { task } from './tables.ts'

/** In our words: whoever gets this has not read the mail, and what it says is in what came out of reading it. */
const REQUEST = `Correo de un cliente
Un cliente ha escrito a la dirección de la empresa. Qué quiere está en la lectura de su correo.
A él ya le contesta quien lee la dirección: reparte solo el trabajo que haya que hacer además.`

/** What `comms` has to ask of the tasks. It cannot do it itself, because work is done with it: see its `intake.ts`. */
export const tasksOfMail: TasksOfMail = {
  async take(tx, { threadId, departmentId }) {
    const [open] = await tx
      .select({ id: task.id })
      .from(task)
      .where(and(eq(task.threadId, threadId), isNull(task.closedAt)))
    // With it in hand: somebody could be closing it right now, and what they say would be left without anybody.
    const held = open && (await holdTask(tx, eq(task.id, open.id)))
    if (held) {
      await passThrough(tx, held.row, departmentId)
      // It answered what they had said until now. What is leaving right then is left alone: it leaves, and what is new
      // is answered apart. The card of somebody who has not answered yet, which has to say this as well, is spec 303.
      await withdrawActions(tx, answersOf(held.row.id), {
        by: PARLIX,
        why: 'El cliente ha vuelto a escribir, y esto contestaba a lo de antes.',
        isLeaving: 'leave',
      })
      held.hasMoved = true
      await show(tx, held)
      await wakeTask(tx, held.row.id)
      return held.row.id
    }
    const row = await openTask(tx, {
      request: REQUEST,
      trusted: false,
      dataUsed: [],
      origin: 'mail',
      requestedBy: { type: 'external', id: null, label: 'Un cliente' },
      budgetUsd: (await readPolicies(tx)).organization.perTaskUsd,
      threadId,
    })
    await passThrough(tx, row, departmentId)
    return row.id
  },
}

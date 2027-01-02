import { randomUUID } from 'node:crypto'
import { MailEnvelope, TOOLS } from '@office/contracts'
import { and, desc, eq } from 'drizzle-orm'
import { isUuid, type OrgTx } from '../../db/index.ts'
import { ApiFailure } from '../../http/failure.ts'
import { composeMail, enqueueOutgoing, messageIdOf } from '../../outbox/index.ts'
import { isOneAddress } from '../../ports/mail.ts'
import type { OutsideTool } from '../approvals/index.ts'
import {
  AI_NOTICE,
  answerTo,
  hasBeenTold,
  hasTooMany,
  hasWrittenTo,
  signatureOf,
  TOO_MANY,
} from './answers.ts'
import { findMailbox } from './mailbox.ts'
import { mailsOfTask } from './readings.ts'
import { mailMessage, mailThread } from './tables.ts'

const Reply = TOOLS['mail.reply'].input.omit({ reason: true }).extend(MailEnvelope.shape)

/**
 * Answering a client. An agent says in which thread and what, and all the rest is put by code: whom it goes to above
 * all, because there is nowhere to say it. It can only be whoever wrote the mail that its own task is about.
 */
export const mailReply: OutsideTool = {
  async prepare(tx, { agent, taskId, args }) {
    const { thread } = await threadOfTask(tx, taskId, String(args.threadId))
    // They wrote while somebody was thinking about what to answer. What they say now takes back what was proposed, and
    // this has not been proposed yet.
    if ((await mailsOfTask(tx, taskId)).some(({ reading }) => reading === null)) {
      throw new ApiFailure(
        'conflict',
        'El cliente ha vuelto a escribir, y eso aún no lo ha leído nadie. Termina sin contestarle: se le contestará a todo cuando se lea.',
      )
    }
    const box = await findMailbox(tx)
    if (!box || !isOneAddress(thread.clientEmail)) {
      throw new ApiFailure('conflict', 'A este cliente no se le puede contestar por correo.')
    }
    if (await hasTooMany(tx, thread.id)) throw new ApiFailure('conflict', TOO_MANY)
    return {
      resolved: {
        from: box.address,
        to: thread.clientEmail,
        subject: answerTo(thread.subject),
        notice: (await hasBeenTold(tx, thread.id)) ? null : AI_NOTICE,
        signature: await signatureOf(tx, agent.name),
      } satisfies MailEnvelope,
      // The address and not the name, which is theirs to write: it could be that of anybody.
      recipient: thread.clientEmail,
      isNew: !(await hasWrittenTo(tx, thread.clientEmail)),
      answering: thread.id,
    }
  },

  async carryOut(tx, { id: actionId, agent, taskId, args, resolved, byItself }) {
    const { threadId, body, from, to, subject, notice, signature } = Reply.parse({
      threadId: args.threadId,
      body: args.body,
      ...resolved,
    })
    const { thread, last } = await threadOfTask(tx, taskId, threadId)
    const message = composeMail({
      to,
      subject,
      paragraphs: [notice, ...body.split(/\n{2,}/)].filter((one) => one !== null),
      closing: signature,
    })
    const outboxId = randomUUID()
    const isAdded = await enqueueOutgoing(
      tx,
      `mail.reply:${actionId}`,
      {
        ...message,
        from: { name: signature, address: from },
        answers: { messageId: `<${last}>`, references: await chainOf(tx, thread.id) },
      },
      { id: outboxId, actionId },
    )
    if (!isAdded) throw new Error('Esa respuesta ya estaba en la bandeja de salida')
    await tx.insert(mailMessage).values({
      threadId: thread.id,
      direction: 'out',
      messageId: messageIdOf(outboxId).slice(1, -1),
      subject: message.subject,
      text: message.text,
      agentId: agent.id,
      agentName: agent.name,
      actionId,
      byItself,
      outboxId,
      taskId,
    })
  },
}

/**
 * The thread that this task is about, with the last mail of it that came in. A model could write the id of any other
 * one: it gets the same answer as if it did not exist.
 */
async function threadOfTask(tx: OrgTx, taskId: string, threadId: string) {
  const isIts = and(
    eq(mailThread.id, threadId),
    eq(mailMessage.taskId, taskId),
    eq(mailMessage.direction, 'in'),
  )
  const [row] = isUuid(threadId)
    ? await tx
        .select({ thread: mailThread, last: mailMessage.messageId })
        .from(mailThread)
        .innerJoin(mailMessage, eq(mailMessage.threadId, mailThread.id))
        .where(isIts)
        .orderBy(desc(mailMessage.at), desc(mailMessage.id))
        .limit(1)
    : []
  if (!row) {
    throw new ApiFailure(
      'not_found',
      'Ese hilo no es el de esta tarea. Contesta en el que te han dado.',
    )
  }
  return row
}

/** As many as it takes for any program to put it with the rest. */
const REFERENCES_MAX = 20

async function chainOf(tx: OrgTx, threadId: string): Promise<string[]> {
  const rows = await tx
    .select({ id: mailMessage.messageId })
    .from(mailMessage)
    .where(eq(mailMessage.threadId, threadId))
    .orderBy(desc(mailMessage.at), desc(mailMessage.id))
    .limit(REFERENCES_MAX)
  return rows.map(({ id }) => `<${id}>`).toReversed()
}

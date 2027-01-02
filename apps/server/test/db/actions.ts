import { randomUUID } from 'node:crypto'
import { type JsonValue, MailEnvelope, TOOLS } from '@office/contracts'
import { eq } from 'drizzle-orm'
import type { OrgTx } from '../../src/db/index.ts'
import type { OutsideTools } from '../../src/modules/approvals/index.ts'
import { action } from '../../src/modules/approvals/tables.ts'
import { taskStep } from '../../src/modules/work/tables.ts'
import { composeMail, enqueueOutgoing } from '../../src/outbox/index.ts'
import { addStep } from './work.ts'

/** An action as the database keeps it, without going through the gate. Without anything else, one that waits. */
export async function addAction(
  tx: OrgTx,
  { taskId, stepId, ...fields }: Partial<typeof action.$inferInsert> & { taskId: string },
) {
  const id = fields.id ?? randomUUID()
  const [step] = await tx.select().from(taskStep).where(eq(taskStep.taskId, taskId))
  await tx.insert(action).values({
    agentId: randomUUID(),
    agentName: 'Agente',
    tool: 'mail.reply',
    effect: 'external',
    args: { body: 'Hola' },
    resolved: {},
    contentHash: '0'.repeat(64),
    reason: 'Prueba',
    dataUsed: [],
    rule: 'autonomy',
    status: 'pending',
    ...fields,
    id,
    taskId,
    stepId: stepId ?? step?.id ?? (await addStep(tx, { taskId })),
  })
  return id
}

const Reply = TOOLS['mail.reply'].input.omit({ reason: true }).extend(MailEnvelope.shape)

/**
 * A `mail.reply` only for the tests: the real one arrives with spec 302. What code adds can be changed half way,
 * as when somebody gives the agent another name.
 */
export function openFakeReply() {
  const world = {
    envelope: {
      from: 'hola@brisanorte.example',
      to: 'ines@cliente.example',
      subject: 'Re: Aire para la oficina',
      notice: 'Te escribe una IA de Brisa Norte.' as string | null,
      signature: 'Agente de ventas · Brisa Norte',
    },
    /** Who wrote each thread, when it is somebody else. */
    writers: new Map<string, string>(),
    isNew: true,
    /** To get in the way. */
    beforePreparing: async () => {},
    beforeCarryingOut: async () => {},
  }
  const outside: OutsideTools = {
    'mail.reply': {
      async prepare(_tx, { args }) {
        await world.beforePreparing()
        const threadId = String(args.threadId)
        const envelope = { ...world.envelope, to: world.writers.get(threadId) ?? world.envelope.to }
        return {
          resolved: envelope,
          recipient: envelope.to,
          isNew: world.isNew,
          answering: threadId,
        }
      },
      async carryOut(tx, { id, args, resolved }) {
        await world.beforeCarryingOut()
        const { to, subject, notice, body, signature } = Reply.parse({ ...args, ...resolved })
        const paragraphs = [notice, body].filter((one) => one !== null)
        const message = composeMail({ to, subject, paragraphs, closing: signature })
        await enqueueOutgoing(tx, `mail.reply:${id}`, message, { actionId: id })
      },
    },
  }
  return { world, outside }
}

export const reply = (body = 'Hola, Inés.', fields: Record<string, JsonValue> = {}) => ({
  threadId: 'hilo-ines',
  body,
  reason: 'Falta un dato, y se lo pregunto.',
  ...fields,
})

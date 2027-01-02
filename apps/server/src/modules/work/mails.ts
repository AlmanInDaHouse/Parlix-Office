import type { MailReading } from '@office/contracts'
import { inArray } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import { actionsOfMail } from '../approvals/index.ts'
import {
  findReader,
  hasTooMany,
  type MailFacts,
  mailsOfTask,
  type Reader,
  type TasksOfMails,
  TOO_MANY,
  tellWaiting,
} from '../comms/index.ts'
import { type MailInTask, NO_MAIL } from './next.ts'
import { readableTitles } from './read.ts'
import { type TaskRow, task } from './tables.ts'
import { line, words } from './words.ts'

// What a task has to do with a client who writes. What comes in, and how it is answered, is up to `comms`.

const NOBODY_READS = 'La empresa ya no tiene ningún agente que lea los correos de los clientes.'

/** What there is to know of the mail of a task to take it on, with whoever reads the address now. */
export async function mailIn(
  tx: OrgTx,
  { id, threadId }: Pick<TaskRow, 'id' | 'threadId'>,
): Promise<MailInTask & { reader: Reader | null }> {
  if (threadId === null) return { ...NO_MAIL, reader: null }
  const reader = await findReader(tx)
  return {
    mails: await mailsOfTask(tx, id),
    reader,
    nobody: reader ? reader.problem : NOBODY_READS,
    enough: (await hasTooMany(tx, threadId)) ? TOO_MANY : null,
  }
}

/** What `comms` has to know of the tasks that its threads are about, for whoever looks at them. */
export const tasksOfMails: TasksOfMails = {
  async statuses(tx, taskIds) {
    if (taskIds.length === 0) return new Map()
    const { id, status } = task
    const rows = await tx
      .select({ id, status })
      .from(task)
      .where(inArray(id, [...taskIds]))
    return new Map(rows.map((row) => [row.id, row.status]))
  },
  titles: readableTitles,
}

/** All that `comms` cannot know by itself of what it sends: see its `facts.ts`. */
export const mailFacts: MailFacts = { actions: actionsOfMail, tasks: tasksOfMails }

/** For whoever closes a task, takes back what it was going to send or changes who can go on. See `tellWaiting`. */
export const tellMailWaiting = (tx: OrgTx) => tellWaiting(tx, mailFacts)

/** As each kind of matter is called in the title of its task, until the orchestrator gives it a better one. */
const MATTERS: Record<MailReading['intent'], string> = {
  sale: 'Petición de un cliente',
  complaint: 'Queja',
  technical: 'Avería',
  billing: 'Factura',
  other: 'Asunto de un cliente',
  junk: 'Publicidad',
}
/** By what came out of reading the mail, and never by the subject that they wrote. */
export function titleFrom({ intent, client }: MailReading): string {
  const who = line(client.company ?? client.name ?? '', 80, '')
  return who ? `${MATTERS[intent]} · ${who}` : MATTERS[intent]
}

/** A model can write what nobody can see, and what Postgres does not take. */
export function fitToKeep(reading: MailReading): MailReading {
  const { client } = reading
  const orNull = (text: string | null, max: number) => (text && line(text, max, '')) || null
  return {
    ...reading,
    summary: words(reading.summary, 600) || 'No se entiende qué pide.',
    client: {
      name: orNull(client.name, 160),
      company: orNull(client.company, 160),
      phone: orNull(client.phone, 40),
    },
    facts: reading.facts.flatMap(({ label, value }) => {
      const fact = { label: line(label, 60, 'Dato'), value: line(value, 200, '') }
      return fact.value ? [fact] : []
    }),
    missing: reading.missing.map((one) => line(one, 300, '')).filter(Boolean),
  }
}

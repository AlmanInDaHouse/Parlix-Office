import type { MailReading } from '@office/contracts'
import type { OrgTx } from '../../db/index.ts'
import {
  findReader,
  hasTooMany,
  mailsOfTask,
  type Reader,
  type TasksOfMail,
  TOO_MANY,
} from '../comms/index.ts'
import { type MailInTask, NO_MAIL } from './next.ts'
import type { TaskRow } from './tables.ts'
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

export const tasksOfMail: TasksOfMail = {
  async take() {
    throw new Error('Todavía no')
  },
}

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

import { AUTONOMY_RULES, TOOLS } from '@office/contracts'
import type { OrgTx } from '../../db/index.ts'
import { isHalted, readAgent } from '../agents/index.ts'
import { type MailboxRow, mailbox } from './tables.ts'

export async function findMailbox(tx: OrgTx): Promise<MailboxRow | null> {
  const [row] = await tx.select().from(mailbox)
  return row ?? null
}

/** Who reads what comes to the address of the company, as things are right now. */
export interface Reader {
  agentId: string
  name: string
  departmentId: string | null
  /** For people: why it can neither read nor answer. Null when it can. */
  problem: string | null
}

const OF_IT = 'Los correos de los clientes los lee'
const ANOTHER = 'Elige otro para la dirección de los clientes y haz seguir la tarea.'

/**
 * The agent of the address. What nobody can read is not lost: its task stays there saying why, so it has to be known
 * before it is given to somebody who would leave it asleep in their queue.
 */
export async function findReader(tx: OrgTx): Promise<Reader | null> {
  const box = await findMailbox(tx)
  if (!box) return null
  const { agentId, departmentId } = box
  const found = await readAgent(tx, agentId)
  if (!found) {
    const problem = `El agente que leía los correos de los clientes ya no existe. ${ANOTHER}`
    return { agentId, name: 'Un agente que ya no existe', departmentId, problem }
  }
  const { name, autonomy, tools } = found
  const of = { agentId, name, departmentId: found.departmentId }
  if (await isHalted(tx, agentId)) {
    return { ...of, problem: `${OF_IT} «${name}», y está parado. Sigue solo cuando se reanude.` }
  }
  const { label, effect } = TOOLS['mail.reply']
  if (!tools.includes('mail.reply')) {
    return { ...of, problem: `${OF_IT} «${name}», y ya no puede usar «${label}». ${ANOTHER}` }
  }
  if (AUTONOMY_RULES[autonomy][effect] === 'refuse') {
    return { ...of, problem: `${OF_IT} «${name}», y está bloqueado. ${ANOTHER}` }
  }
  return { ...of, problem: null }
}

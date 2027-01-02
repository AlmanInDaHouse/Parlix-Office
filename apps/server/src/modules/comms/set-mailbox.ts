import { TOOLS } from '@office/contracts'
import type { Mailbox } from '@office/contracts/api'
import { sql } from 'drizzle-orm'
import type { OrgContext } from '../../http/context.ts'
import { ApiFailure } from '../../http/failure.ts'
import { isOneAddress } from '../../ports/mail.ts'
import { reasonsOf } from '../../report.ts'
import { readAgent } from '../agents/index.ts'
import { quoted, writeAudit } from '../audit/index.ts'
import { findMailbox } from './mailbox.ts'
import { mailbox } from './tables.ts'

export function readMailbox(context: OrgContext): Promise<{ mailbox: Mailbox | null }> {
  return context.run(
    async (tx) => {
      const box = await findMailbox(tx)
      return { mailbox: box && { address: box.address, agentId: box.agentId } }
    },
    { readOnly: true },
  )
}

const wrong = (field: 'address' | 'agentId', message: string) =>
  new ApiFailure('invalid', message, [{ path: [field], message }])

/**
 * Where clients write to, and who reads it. With another address, what had got there before does not come in: it was
 * not for the company.
 */
export function setMailbox(context: OrgContext, asked: Mailbox): Promise<{ mailbox: Mailbox }> {
  const address = asked.address.toLowerCase()
  // With the letters of any keyboard: one that looks like another is not the same.
  if (!isOneAddress(address) || !/^[\x21-\x7e]+$/.test(address)) {
    throw wrong('address', 'Escribe una sola dirección de correo, sin acentos ni espacios.')
  }
  return context.run(async (tx) => {
    // Whoever is taking in a mail has it in their hands, and ends first.
    const [before] = await tx.select().from(mailbox).for('update')
    const agent = await readAgent(tx, asked.agentId)
    if (!agent) throw wrong('agentId', 'Ese agente no existe.')
    const { label } = TOOLS['mail.reply']
    if (!agent.tools.includes('mail.reply')) {
      throw wrong(
        'agentId',
        `${quoted(agent.name)} no puede usar ${quoted(label)}. Dáselo antes, o elige otro agente.`,
      )
    }
    const now = { address, agentId: agent.id, departmentId: agent.departmentId }
    await tx
      .insert(mailbox)
      .values(now)
      .onConflictDoUpdate({
        target: mailbox.orgId,
        set: {
          ...now,
          since: sql`CASE WHEN ${mailbox.address} = ${address}
            THEN ${mailbox.since} ELSE clock_timestamp() END`,
        },
      })
      .catch((error: unknown) => {
        if (!isTaken(error)) throw error
        // Nothing of whose it is.
        throw new ApiFailure('conflict', 'Esa dirección no está libre. Elige otra.', [
          { path: ['address'], message: 'Esa dirección no está libre.' },
        ])
      })
    await writeAudit(tx, {
      topic: 'mail',
      actor: context.actor,
      action: 'mailbox.changed',
      text: before
        ? 'ha cambiado la dirección de los clientes'
        : 'ha puesto la dirección de los clientes',
      details: [
        { label: 'Dirección', value: address },
        { label: 'Quién la lee', value: quoted(agent.name) },
      ],
      subject: { type: 'mailbox', id: null, label: address },
      departmentId: agent.departmentId,
      data: {
        address,
        agentId: agent.id,
        before: before ? { address: before.address, agentId: before.agentId } : null,
      },
    })
    return { mailbox: { address, agentId: agent.id } }
  })
}

/** Postgres says which rule it breaks, and this one looks at every company. */
const isTaken = (error: unknown) =>
  [...reasonsOf(error)].some(
    (reason) =>
      reason instanceof Error && 'constraint' in reason && reason.constraint === 'mailbox_address',
  )

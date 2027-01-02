import { type Database, isOutage } from '../../db/index.ts'
import type { Envelope, InboxPort, Opened } from '../../ports/inbox.ts'
import { report } from '../../report.ts'
import { receive, type TasksOfMail } from './intake.ts'
import { mailbox } from './tables.ts'

export interface ReceptionDependencies {
  database: Pick<Database, 'withOrg'>
  listCompanies(): Promise<string[]>
  inbox: InboxPort
  tasks: TasksOfMail
}

/** How many times it tries with one that does not get in before taking it in without what it says. */
const TRIES_MAX = 5
/** One that got there before another may be seen after it. */
const OVERLAP_MS = 60_000

/**
 * Whoever looks at whether clients have written. It asks often, and as long as nothing has come it asks nothing else:
 * the database does not get to know. All that it remembers can be lost, because one that is already in does not get
 * in twice.
 */
export function openReception({ database, listCompanies, inbox, tasks }: ReceptionDependencies) {
  let seen: string | null = null
  /** From when it has to look. Without it, from when the first address was set. */
  let from: Date | null = null
  /** The ones that it has already attended to, with when they came. */
  const done = new Map<string, Date>()
  /** Of those, the ones that were for nobody that it knew. */
  const strangers = new Set<string>()
  /** What addresses there were, and since when, the last time. */
  let known = ''
  /** The ones that have not got in, and how many times. */
  const failed = new Map<string, number>()

  async function findAddresses() {
    const all: (typeof mailbox.$inferSelect)[] = []
    for (const orgId of await listCompanies()) {
      const find = { readOnly: true }
      all.push(...(await database.withOrg(orgId, (tx) => tx.select().from(mailbox), find)))
    }
    return all
  }

  /** What goes wrong here is thrown when it is not because of this mail: then none of them would get in. */
  async function attend(envelope: Envelope, orgIds: readonly string[], signal: AbortSignal) {
    const takeIn = async (opened: Opened) => {
      for (const orgId of orgIds) {
        await database.withOrg(orgId, (tx) => receive(tx, { envelope, opened }, tasks))
      }
    }
    try {
      await takeIn(await inbox.open(envelope, signal))
    } catch (error) {
      if (signal.aborted || isOutage(error)) throw error
      // Whoever keeps them may not be there any more.
      await inbox.mark(signal)
      const times = (failed.get(envelope.id) ?? 0) + 1
      if (times < TRIES_MAX) return void failed.set(envelope.id, times)
      report('Un correo no ha podido entrar entero, y entra sin lo que dice', error)
      await takeIn(unread(envelope)).catch((worse) => {
        if (isOutage(worse)) throw worse
        report('Un correo no ha podido entrar, y se queda fuera hasta el próximo arranque', worse)
      })
    }
    failed.delete(envelope.id)
    done.set(envelope.id, envelope.at)
  }

  return {
    async look(signal: AbortSignal): Promise<void> {
      const mark = await inbox.mark(signal)
      if (mark === seen && failed.size === 0) return
      const addresses = await findAddresses()
      const now = addresses.map((box) => `${box.orgId} ${box.address} ${+box.since}`).toSorted()
      if (now.join() !== known) {
        // Somebody may have set one just before a client wrote to it: what was for nobody is looked at again.
        for (const id of strangers) done.delete(id)
        strangers.clear()
        from = null
        known = now.join()
      }
      const since = from?.getTime() ?? Math.min(...addresses.map((box) => box.since.getTime()))
      // Whoever sets the first one later does not get what had come before.
      if (addresses.length > 0) {
        for (const envelope of await inbox.since(new Date(since), signal)) {
          if (done.has(envelope.id)) continue
          const to = new Set(envelope.to.map((one) => one.trim().toLowerCase()))
          const its = addresses.filter((box) => to.has(box.address) && envelope.at > box.since)
          // What is for somebody else is not even opened: everybody's mail is there.
          if (its.length === 0) {
            done.set(envelope.id, envelope.at)
            strangers.add(envelope.id)
          } else {
            const orgIds = its.map(({ orgId }) => orgId)
            await attend(envelope, orgIds, signal)
          }
        }
        if (failed.size === 0) forget(since)
      }
      seen = mark
    },
  }

  /** What is far behind is neither asked for again nor remembered. */
  function forget(since: number) {
    const last = Math.max(since, ...[...done.values()].map((at) => at.getTime() - OVERLAP_MS))
    from = new Date(last)
    for (const [id, at] of done) {
      if (at > from) continue
      done.delete(id)
      strangers.delete(id)
    }
  }
}

/** One that there is no way to open, with what was written outside. */
const unread = ({ messageId, from, subject }: Envelope): Opened => ({
  mail: {
    messageId,
    from,
    subject: subject.slice(0, 1000),
    text: '',
    html: '',
    attachments: [],
    headers: new Map(),
  },
  problem: 'Ha fallado algo al abrirlo. Está entero en el servidor de correo.',
})

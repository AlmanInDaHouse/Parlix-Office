import type { EventActor } from '@office/contracts'
import type { Session } from '@office/contracts/api'
import type { Database, OrgTx } from '../db/index.ts'

/** What a handler gets: who is asking and a way into the database that is already theirs alone. */
export interface OrgContext {
  orgId: string
  session: Session
  /** The person behind the request, ready to sign an event or an audit entry. */
  actor: EventActor
  run<T>(fn: (tx: OrgTx) => Promise<T>, options?: Parameters<Database['withOrg']>[2]): Promise<T>
  /**
   * The same person as they are now, or the failure that says why not: for what has waited for its turn
   * since they came in. It reads through the transaction that has waited, because if each of those who wait
   * needed one more connection, a long enough queue would never move again.
   */
  again(tx: OrgTx): Promise<OrgContext>
}

export function toOrgContext(
  database: Database,
  orgId: string,
  session: Session,
  again: OrgContext['again'],
): OrgContext {
  return {
    orgId,
    session,
    actor: { type: 'user', id: session.user.id, label: session.user.name },
    run: (fn, options) => database.withOrg(orgId, fn, options),
    again,
  }
}

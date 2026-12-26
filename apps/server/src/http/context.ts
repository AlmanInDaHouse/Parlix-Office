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
}

/** Says who is behind a request, or null when nobody has signed in. */
export type SessionResolver = (request: Request) => Promise<Session | null>

export function toOrgContext(database: Database, session: Session): OrgContext | null {
  const orgId = session.organization?.id
  if (!orgId) return null
  return {
    orgId,
    session,
    actor: { type: 'user', id: session.user.id, label: session.user.name },
    run: (fn, options) => database.withOrg(orgId, fn, options),
  }
}

import type { Database, OrgTx } from '../../db/index.ts'
import type { EventHub } from '../../events/index.ts'

/** Something that stops being wanted while it is being done, such as a call to a model. */
export interface Watch {
  /** Goes off as soon as it is not wanted any more, or when there is no way to know. */
  signal: AbortSignal
  /** Why there is no way to know, when that is what has happened. */
  problem(): unknown
  close(): void
}

const LOOK_AGAIN_MS = 60_000

/** Nobody cuts it from outside: it looks by itself every time that something happens in the company. */
export function watch(
  { database, hub }: { database: Pick<Database, 'withOrg'>; hub: Pick<EventHub, 'subscribe'> },
  orgId: string,
  isOff: (tx: OrgTx) => Promise<boolean>,
): Watch {
  const cut = new AbortController()
  const subscription = hub.subscribe(orgId)
  let open = true
  let problem: unknown = null
  const look = async () => {
    while (open) {
      await subscription.next(LOOK_AGAIN_MS)
      if (!open) return
      if (await database.withOrg(orgId, isOff, { readOnly: true })) return cut.abort()
    }
  }
  look().catch((error) => {
    // Whoever cannot find out whether it is still wanted does not go on.
    problem = error
    cut.abort()
  })
  return {
    signal: cut.signal,
    problem: () => problem,
    close() {
      open = false
      subscription.close()
    },
  }
}

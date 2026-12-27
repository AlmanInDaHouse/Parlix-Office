import type { Session } from '@office/contracts/api'
import { type ApiCallError, isRefusal } from '../api/client.ts'

/** Why the office cannot be shown to whoever is looking, or null if that is not what happens. */
export function whyOut(session: Session | undefined, error: ApiCallError | null) {
  if (isRefusal(error)) return error.code === 'not_member' ? 'no-access' : 'signed-out'
  return session && !session.organization ? 'no-company' : null
}

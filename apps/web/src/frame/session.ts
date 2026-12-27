import type { OrganizationRef, Permission, Session } from '@office/contracts/api'
import { createContext, use } from 'react'

/** Inside the frame somebody has always signed in, and they are always in a company. */
export type OpenSession = Session & { organization: OrganizationRef }

export const SessionContext = createContext<OpenSession | null>(null)

export function useSession(): OpenSession {
  const session = use(SessionContext)
  if (!session) throw new Error('useSession solo vale dentro de src/frame/Frame.tsx')
  return session
}

/** At least in one department. For what is shown before knowing in which one, like the menu. */
export const canSomewhere = ({ grants }: Pick<Session, 'grants'>, permission: Permission) =>
  grants.some((grant) => grant.permission === permission)

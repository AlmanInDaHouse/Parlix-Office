import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { writeApproval } from '../address.ts'

/** To a request: next to where one is, in the office, or to its own page. */
export function ApprovalLink({
  approvalId,
  isBeside,
  className,
  children,
}: {
  approvalId: string
  isBeside: boolean
  className: string
  children: ReactNode
}) {
  return isBeside ? (
    <Link
      to="."
      search={(now) => ({ ...now, ver: writeApproval(approvalId) })}
      className={className}
    >
      {children}
    </Link>
  ) : (
    <Link to="/aprobaciones/$approvalId" params={{ approvalId }} className={className}>
      {children}
    </Link>
  )
}

import type { ApiError, ApiErrorCode } from '@office/contracts/api'

export const STATUS = {
  invalid: 400,
  unauthenticated: 401,
  not_member: 403,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  sensitive_text: 422,
  rate_limited: 429,
  internal: 500,
} as const satisfies Record<ApiErrorCode, number>

export type Issue = NonNullable<ApiError['error']['issues']>[number]
/** Nobody corrects more than these at once, and a wrong list could bring one for each of its elements. */
export const MOST_ISSUES = 100

/** An error the person can understand and act on. Anything else reaches them as `internal`. */
export class ApiFailure extends Error {
  readonly code: ApiErrorCode
  readonly issues: Issue[] | undefined

  constructor(code: ApiErrorCode, message: string, issues?: Issue[]) {
    super(message)
    this.code = code
    this.issues = issues?.slice(0, MOST_ISSUES)
  }
}

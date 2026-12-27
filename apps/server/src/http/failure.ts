import type { ApiErrorCode } from '@office/contracts/api'

export const STATUS = {
  invalid: 400,
  unauthenticated: 401,
  unconfirmed: 403,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  sensitive_text: 422,
  rate_limited: 429,
  internal: 500,
} as const satisfies Record<ApiErrorCode, number>

/** An error the person can understand and act on. Anything else reaches them as `internal`. */
export class ApiFailure extends Error {
  readonly code: ApiErrorCode
  readonly issues: { path: (string | number)[]; message: string }[] | undefined

  constructor(code: ApiErrorCode, message: string, issues?: ApiFailure['issues']) {
    super(message)
    this.code = code
    this.issues = issues
  }
}

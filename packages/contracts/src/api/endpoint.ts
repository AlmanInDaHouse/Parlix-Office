import * as z from 'zod'

export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete'

/** Who can call something: anybody, whoever has signed in, or only the people of a company. */
export type Access = 'anyone' | 'account' | 'company'

/**
 * Whatever belongs to a company is asked for saying which one. Nobody guesses it: the same person can
 * have two of them open in two windows, and lose one of them while looking at it.
 */
export const ORGANIZATION_HEADER = 'x-organization-id'
export const ORGANIZATION_QUERY = 'organization'

/**
 * The same, in the address, for what does not answer in JSON (`streamRoutes`): a browser opens the
 * live channel and the downloads on its own, and nobody can add a header there.
 */
export function inOrganization(path: string, organizationId: string): string {
  const [route, query] = path.split('?')
  const search = new URLSearchParams(query)
  search.set(ORGANIZATION_QUERY, organizationId)
  return `${route}?${search}`
}

/**
 * One entry of the API. The server builds its route from it and the web its call, so the format of
 * every request and response is written exactly once.
 */
export interface Endpoint<
  Params extends z.ZodType | undefined = z.ZodType | undefined,
  Query extends z.ZodType | undefined = z.ZodType | undefined,
  Body extends z.ZodType | undefined = z.ZodType | undefined,
  Response extends z.ZodType = z.ZodType,
  Who extends Access = Access,
> {
  access: Who
  method: HttpMethod
  /** OpenAPI style: `/api/people/{personId}`. */
  path: `/api/${string}`
  summary: string
  params: Params
  query: Query
  body: Body
  response: Response
}

type Optional<T> = T extends z.ZodType ? T : undefined

export function endpoint<
  Response extends z.ZodType,
  Params extends z.ZodType | undefined = undefined,
  Query extends z.ZodType | undefined = undefined,
  Body extends z.ZodType | undefined = undefined,
  Who extends Access = 'company',
>(definition: {
  /** `company` when it is not said: whatever is opened up is opened on purpose. */
  access?: Who
  method: HttpMethod
  path: `/api/${string}`
  summary: string
  params?: Params
  query?: Query
  body?: Body
  response: Response
}): Endpoint<Optional<Params>, Optional<Query>, Optional<Body>, Response, Who> {
  return {
    access: definition.access ?? ('company' as Who),
    method: definition.method,
    path: definition.path,
    summary: definition.summary,
    params: definition.params as Optional<Params>,
    query: definition.query as Optional<Query>,
    body: definition.body as Optional<Body>,
    response: definition.response,
  }
}

export const ApiErrorCode = z.enum([
  'unauthenticated',
  /** Whoever asks is not in the company the request is for, or not any more. Exists or not. */
  'not_member',
  'forbidden',
  'not_found',
  'conflict',
  'invalid',
  'sensitive_text',
  'rate_limited',
  'internal',
])
export type ApiErrorCode = z.infer<typeof ApiErrorCode>

export const ApiError = z.strictObject({
  error: z.strictObject({
    code: ApiErrorCode,
    /** Written for the person in front of the screen, in Spanish. */
    message: z.string(),
    issues: z
      .array(
        z.strictObject({
          path: z.array(z.union([z.string(), z.number()])),
          message: z.string(),
        }),
      )
      .optional(),
  }),
})
export type ApiError = z.infer<typeof ApiError>

export const Done = z.strictObject({ ok: z.literal(true) })

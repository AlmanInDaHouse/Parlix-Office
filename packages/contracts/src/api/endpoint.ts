import * as z from 'zod'

export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete'

/**
 * One entry of the API. The server builds its route from it and the web its call, so the format of
 * every request and response is written exactly once.
 */
export interface Endpoint<
  Params extends z.ZodType | undefined = z.ZodType | undefined,
  Query extends z.ZodType | undefined = z.ZodType | undefined,
  Body extends z.ZodType | undefined = z.ZodType | undefined,
  Response extends z.ZodType = z.ZodType,
> {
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
>(definition: {
  method: HttpMethod
  path: `/api/${string}`
  summary: string
  params?: Params
  query?: Query
  body?: Body
  response: Response
}): Endpoint<Optional<Params>, Optional<Query>, Optional<Body>, Response> {
  return {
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
  /** The password is right, but nobody has followed the link sent to that address yet. */
  'unconfirmed',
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

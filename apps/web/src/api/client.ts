import {
  ApiError,
  type Endpoint,
  type EndpointName,
  type Endpoints,
  endpoints,
  ORGANIZATION_HEADER,
  type Session,
} from '@office/contracts/api'
import type * as z from 'zod'
import { currentCompany, workIn } from './company.ts'

type Part<Key extends string, Schema> = Schema extends z.ZodType
  ? { [K in Key]: z.input<Schema> }
  : object
export type CallInput<E extends Endpoint> = Part<'params', E['params']> &
  Part<'query', E['query']> &
  Part<'body', E['body']>
export type CallOutput<N extends EndpointName> = z.output<Endpoints[N]['response']>

export type Arguments<E extends Endpoint> = object extends CallInput<E> ? [] : [input: CallInput<E>]

/** The message is written for the person using the app, so it can be shown as it is. */
export class ApiCallError extends Error {
  readonly code: ApiError['error']['code'] | 'offline'
  readonly issues: ApiError['error']['issues']

  constructor(
    code: ApiCallError['code'],
    message: string,
    issues?: ApiCallError['issues'],
    cause?: unknown,
  ) {
    super(message, { cause })
    this.code = code
    this.issues = issues
  }
}

const REFUSALS = ['unauthenticated', 'not_member', 'forbidden'] as const

/** Nobody has signed in, or this account cannot do it. Asking again gives the same answer. */
export const isRefusal = (
  error: unknown,
): error is ApiCallError & { code: (typeof REFUSALS)[number] } =>
  error instanceof ApiCallError && REFUSALS.some((code) => code === error.code)

/** The server could not answer. Whatever else it says, it would say again. */
export const mayPass = ({ code }: ApiCallError) => code === 'offline' || code === 'internal'

/** Calls an endpoint by name. What it accepts and returns comes from packages/contracts. */
export async function call<N extends EndpointName>(
  name: N,
  ...[input]: Arguments<Endpoints[N]>
): Promise<CallOutput<N>> {
  const endpoint: Endpoint = endpoints[name]
  const { params, query, body } = (input ?? {}) as {
    params?: Record<string, unknown>
    query?: Record<string, unknown>
    body?: unknown
  }
  const path = endpoint.path.replace(/\{(\w+)\}/g, (_match, key: string) =>
    encodeURIComponent(String(params?.[key])),
  )
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) search.set(key, String(value))
  }

  const company = currentCompany()
  let response: Response
  try {
    response = await fetch(search.size > 0 ? `${path}?${search}` : path, {
      method: endpoint.method.toUpperCase(),
      headers: {
        ...(company && { [ORGANIZATION_HEADER]: company }),
        ...(body !== undefined && { 'content-type': 'application/json' }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    })
  } catch {
    throw new ApiCallError('offline', 'No hay conexión con el servidor.')
  }
  const payload: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const { error } = ApiError.safeParse(payload).data ?? {}
    throw new ApiCallError(
      error?.code ?? 'internal',
      error?.message ?? 'El servidor no responde como se esperaba.',
      error?.issues,
    )
  }
  const answer = endpoint.response.safeParse(payload)
  if (!answer.success) {
    throw new ApiCallError(
      'internal',
      'El servidor ha contestado algo que esta pantalla no entiende. Recarga la página.',
      undefined,
      answer.error,
    )
  }
  if (name === 'getSession' && !currentCompany())
    workIn((answer.data as Session).organization?.id ?? null)
  return answer.data as CallOutput<N>
}

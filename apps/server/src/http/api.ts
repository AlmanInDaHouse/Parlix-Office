import type { HttpBindings } from '@hono/node-server'
import { createRoute, OpenAPIHono } from '@hono/zod-openapi'
import { ApiError, can, type Endpoint, type Permission, type Session } from '@office/contracts/api'
import type { Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import * as z from 'zod'
import type { Database } from '../db/index.ts'
import { type OrgContext, type SessionResolver, toOrgContext } from './context.ts'
import { ApiFailure, STATUS } from './failure.ts'
import { explainIssue } from './issues.ts'
import { onlyFromOurWeb } from './origin.ts'

z.config({ localeError: explainIssue })

type Parsed<T> = T extends z.ZodType ? z.output<T> : undefined

export interface EndpointInput<E extends Endpoint> {
  params: Parsed<E['params']>
  query: Parsed<E['query']>
  body: Parsed<E['body']>
}
export type EndpointOutput<E extends Endpoint> = z.input<E['response']>

export interface ApiOptions {
  database: Database
  resolveSession: SessionResolver
  /** Where the web lives. Nothing is written from anywhere else. */
  webOrigin: string
}

/** What the few endpoints that deal with the session itself need to know about the request. */
export interface Call {
  request: Request
  /** Network address of whoever calls. From the socket, because a header can say anything. */
  address: string | null
  /** Adds a header to the answer, such as the cookie of a new session. */
  reply(name: string, value: string): void
}

/** `Partial`: the tests call the app without a socket behind. */
interface ApiEnv {
  Bindings: Partial<HttpBindings>
  Variables: { admitted: unknown }
}

/** The answer of what has nothing to tell apart from having been done. */
export const DONE = { ok: true } as const

const errorContent = { content: { 'application/json': { schema: ApiError } } }

/**
 * Builds the HTTP API from the endpoints in packages/contracts. Requests and responses are both
 * checked against them, so what the documentation says and what the server does cannot drift apart.
 */
export class Api {
  readonly app: OpenAPIHono<ApiEnv>
  readonly #options: ApiOptions

  constructor(options: ApiOptions) {
    this.#options = options
    this.app = new OpenAPIHono<ApiEnv>({
      defaultHook: (result, c) => {
        if (result.success) return
        const issues = result.error.issues.map((issue) => ({
          path: issue.path.map((key) => (typeof key === 'number' ? key : String(key))),
          message: issue.message,
        }))
        return failureResponse(
          c,
          new ApiFailure('invalid', 'Hay datos que no son válidos.', issues),
        )
      },
    })
    this.app.onError((error, c) => {
      if (error instanceof ApiFailure) return failureResponse(c, error)
      // What Hono refuses by itself: a body that is not JSON, or that does not say it is.
      if (error instanceof HTTPException && error.status < 500) {
        return failureResponse(c, new ApiFailure('invalid', 'La petición no se entiende.'))
      }
      console.error(`${c.req.method} ${c.req.path}`, error)
      return failureResponse(c, new ApiFailure('internal', 'Algo ha fallado en el servidor.'))
    })
    this.app.notFound((c) => failureResponse(c, new ApiFailure('not_found', 'Esa ruta no existe.')))
    this.app.use('/api/*', async (c, next) => {
      // Whoever sits at this computer after you sign out cannot get your company back from the cache.
      c.header('Cache-Control', 'no-store')
      await next()
    })
    this.app.use('/api/*', onlyFromOurWeb(options.webOrigin))
  }

  /** The session behind a request, or an `unauthenticated` failure. */
  async identify(request: Request): Promise<Session> {
    const session = await this.#options.resolveSession(request)
    if (!session) throw new ApiFailure('unauthenticated', 'Tienes que iniciar sesión.')
    return session
  }

  /** The signed-in person and their company, or an `unauthenticated` / `forbidden` failure. */
  async authenticate(request: Request): Promise<OrgContext> {
    const context = toOrgContext(this.#options.database, await this.identify(request))
    if (!context) throw new ApiFailure('forbidden', 'Tu cuenta no pertenece a ninguna empresa.')
    return context
  }

  /**
   * An endpoint for people inside a company. `permission` asks for it over the whole company; when it
   * depends on the department, the handler checks it with `requirePermission` or `reachOf`.
   */
  route<E extends Endpoint>(
    endpoint: E,
    options: { permission?: Permission },
    handler: (input: EndpointInput<E>, context: OrgContext) => Promise<EndpointOutput<E>>,
  ) {
    this.#register(
      endpoint,
      async (request) => {
        const context = await this.authenticate(request)
        if (options.permission) requirePermission(context, options.permission)
        return context
      },
      (input, _call, context) => handler(input, context),
    )
  }

  /** An endpoint for whoever has signed in, with a company or still without one. */
  signedIn<E extends Endpoint>(
    endpoint: E,
    handler: (input: EndpointInput<E>, call: Call, session: Session) => Promise<EndpointOutput<E>>,
  ) {
    this.#register(endpoint, (request) => this.identify(request), handler)
  }

  /** An endpoint for anybody, without an account. A test keeps the list of the ones there are. */
  open<E extends Endpoint>(
    endpoint: E,
    handler: (input: EndpointInput<E>, call: Call) => Promise<EndpointOutput<E>>,
  ) {
    this.#register(endpoint, async () => null, handler)
  }

  /** `admit` runs before anything of the request is read: a stranger does not even get to be wrong. */
  #register<E extends Endpoint, Admitted>(
    endpoint: E,
    admit: (request: Request) => Promise<Admitted>,
    handler: (
      input: EndpointInput<E>,
      call: Call,
      admitted: Admitted,
    ) => Promise<EndpointOutput<E>>,
  ) {
    const route = createRoute({
      method: endpoint.method,
      path: endpoint.path,
      summary: endpoint.summary,
      middleware: async (c: Context<ApiEnv>, next: () => Promise<void>) => {
        c.set('admitted', await admit(c.req.raw))
        await next()
      },
      request: {
        ...(endpoint.params && { params: endpoint.params as z.ZodObject }),
        ...(endpoint.query && { query: endpoint.query as z.ZodObject }),
        ...(endpoint.body && {
          body: { required: true, content: { 'application/json': { schema: endpoint.body } } },
        }),
      },
      responses: {
        200: {
          description: endpoint.summary,
          content: { 'application/json': { schema: endpoint.response } },
        },
        400: { description: 'Datos no válidos', ...errorContent },
        401: { description: 'Sin iniciar sesión', ...errorContent },
        403: { description: 'Sin permiso', ...errorContent },
        404: { description: 'No existe', ...errorContent },
        409: { description: 'Choca con otro cambio', ...errorContent },
        429: { description: 'Demasiados intentos', ...errorContent },
      },
    })
    const handle = async (c: Context<ApiEnv>) => {
      const valid = c.req.valid as (target: string) => unknown
      const input = {
        params: endpoint.params ? valid.call(c.req, 'param') : undefined,
        query: endpoint.query ? valid.call(c.req, 'query') : undefined,
        body: endpoint.body ? valid.call(c.req, 'json') : undefined,
      } as EndpointInput<E>
      const call: Call = {
        request: c.req.raw,
        address: c.env?.incoming?.socket.remoteAddress ?? null,
        reply: (name, value) => c.header(name, value, { append: true }),
      }
      const output = await handler(input, call, c.get('admitted') as Admitted)
      return c.json(endpoint.response.parse(output) as object)
    }
    this.app.openapi(route, handle as never)
  }
}

export function requirePermission(
  context: Pick<OrgContext, 'session'>,
  permission: Permission,
  departmentId: string | null = null,
) {
  if (!can(context.session, permission, departmentId)) {
    throw new ApiFailure('forbidden', 'No tienes permiso para hacer esto.')
  }
}

/** The departments where somebody has a permission. Null is the whole company; nowhere, a refusal. */
export function reachOf(
  { session }: Pick<OrgContext, 'session'>,
  permission: Permission,
): string[] | null {
  const grants = session.grants.filter((grant) => grant.permission === permission)
  if (grants.length === 0) {
    throw new ApiFailure('forbidden', 'No tienes permiso para hacer esto.')
  }
  const everywhere = grants.some(({ departmentIds }) => departmentIds === null)
  return everywhere ? null : grants.flatMap(({ departmentIds }) => departmentIds ?? [])
}

function failureResponse(c: Context, failure: ApiFailure) {
  const body: ApiError = {
    error: {
      code: failure.code,
      message: failure.message,
      ...(failure.issues && { issues: failure.issues }),
    },
  }
  return c.json(body, STATUS[failure.code])
}

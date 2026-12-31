import type { HttpBindings } from '@hono/node-server'
import { OpenAPIHono } from '@hono/zod-openapi'
import {
  ApiError,
  can,
  type Endpoint,
  ORGANIZATION_HEADER,
  ORGANIZATION_QUERY,
  type Permission,
  type Session,
  type streamRoutes,
} from '@office/contracts/api'
import type { Context } from 'hono'
import * as z from 'zod'
import type { Identity } from '../accounts/index.ts'
import type { Database, OrgTx } from '../db/index.ts'
import { report } from '../report.ts'
import { addressOf } from './address.ts'
import { BODY_LIMIT, type BodyLimit, discardRest, readJson } from './body.ts'
import { type OrgContext, toOrgContext } from './context.ts'
import { ApiFailure, STATUS } from './failure.ts'
import { explainIssue } from './issues.ts'
import { onlyFromOurWeb } from './origin.ts'

z.config({ localeError: explainIssue })

type Parsed<T> = T extends z.ZodType ? z.output<T> : undefined

export interface EndpointInput<E extends Pick<Endpoint, 'params' | 'query' | 'body'>> {
  params: Parsed<E['params']>
  query: Parsed<E['query']>
  body: Parsed<E['body']>
}
export type EndpointOutput<E extends Endpoint> = z.input<E['response']>

export interface ApiOptions {
  database: Database
  /** Whose request it is, or null when nobody has signed in. */
  identify(request: Request): Promise<Identity | null>
  /**
   * What an account is in a company, read again each time. Null when it is not in it, whether that
   * company exists or not. Without one it says where the account would start. Inside a transaction of
   * that company, it reads through it.
   */
  readSession(
    identity: Identity,
    organizationId: string | null,
    tx?: OrgTx,
  ): Promise<Session | null>
  /** Where the web lives. Nothing is written from anywhere else. */
  webOrigin: string
}

/** What the few endpoints that deal with accounts need to know about the request itself. */
export interface Call {
  request: Request
  /** Network address of whoever calls. */
  address: string | null
  /** The company it says it is for, in the endpoints that admit one without needing it. */
  organizationId: string | null
  /** Adds a header to the answer, such as the cookie of a new session. */
  reply(name: string, value: string): void
}

export interface RouteOptions {
  /** Asked for over the whole company. When it depends on the department, the handler checks it. */
  permission?: Permission
  /** For what does not fit in `BODY_LIMIT`: `upTo` or, if it brings a file, `withFile`. */
  limit?: BodyLimit
}

/** `Partial`: the tests call the app without a socket behind. */
interface ApiEnv {
  Bindings: Partial<HttpBindings>
}
type ApiContext = Context<ApiEnv>

/** The answer of what has nothing to tell apart from having been done. */
export const DONE = { ok: true } as const

/**
 * Builds the HTTP API from the endpoints in packages/contracts. Requests and responses are both
 * checked against them, so what the documentation says and what the server does cannot drift apart.
 *
 * Who can call an endpoint is in its contract, and each kind has its own way in: one that belongs to a
 * company does not compile anywhere but in `route`.
 */
export class Api {
  readonly app: OpenAPIHono<ApiEnv>
  readonly #options: ApiOptions

  constructor(options: ApiOptions) {
    this.#options = options
    this.app = new OpenAPIHono<ApiEnv>()
    this.app.onError((error, c) => {
      if (error instanceof ApiFailure) return failureResponse(c, error)
      report(`${c.req.method} ${c.req.path}`, error)
      return failureResponse(c, new ApiFailure('internal', 'Algo ha fallado en el servidor.'))
    })
    this.app.notFound((c) => failureResponse(c, new ApiFailure('not_found', 'Esa ruta no existe.')))
    this.app.use('/api/*', async (c, next) => {
      await next()
      await discardRest(c.req.raw)
    })
    this.app.use('/api/*', async (c, next) => {
      // Whoever sits at this computer after you sign out cannot get your company back from the cache.
      c.header('Cache-Control', 'no-store')
      // The character zero. No name nor id has it, and Postgres breaks when it finds one.
      if (c.req.url.includes('%00')) throw new ApiFailure('invalid', 'Esa dirección no vale.')
      await next()
    })
    this.app.use('/api/*', onlyFromOurWeb(options.webOrigin))
  }

  /** The account behind a request, or an `unauthenticated` failure. */
  async identify(request: Request): Promise<Identity> {
    const identity = await this.#options.identify(request)
    if (!identity) throw new ApiFailure('unauthenticated', 'Tienes que iniciar sesión.')
    return identity
  }

  /** What an account is in a company or, without one, where it would start. */
  async sessionOf(identity: Identity, organizationId: string | null, tx?: OrgTx): Promise<Session> {
    const session = await this.#options.readSession(identity, organizationId, tx)
    if (!session) {
      throw new ApiFailure(
        'not_member',
        'Tu cuenta no tiene acceso a esta empresa. Si lo necesitas, pídeselo a quien la administra.',
      )
    }
    return session
  }

  /**
   * Somebody who is right now in the company they ask for, or the failure that says why not. It never
   * looks for another one to put in its place.
   */
  async enter(
    request: Request,
    organizationId: string | undefined,
    tx?: OrgTx,
  ): Promise<OrgContext> {
    const identity = await this.identify(request)
    if (!organizationId) {
      throw new ApiFailure(
        'invalid',
        'La petición no dice para qué empresa es. Vuelve a cargar la página.',
      )
    }
    const session = await this.sessionOf(identity, organizationId, tx)
    return toOrgContext(this.#options.database, organizationId, session, (tx) =>
      this.enter(request, organizationId, tx),
    )
  }

  /** An endpoint for the people of a company, which the request says in a header. */
  route<E extends Endpoint & { access: 'company' }>(
    endpoint: E,
    options: RouteOptions,
    handler: (input: EndpointInput<E>, context: OrgContext) => Promise<EndpointOutput<E>>,
  ) {
    const enter = (c: ApiContext) =>
      this.#enterAllowed(c, c.req.header(ORGANIZATION_HEADER), options)
    this.#register(endpoint, { ...options, company: 'required' }, enter, (input, _call, context) =>
      handler(input, context),
    )
  }

  /** An endpoint for whoever has signed in, with a company or still without one. */
  signedIn<E extends Endpoint & { access: 'account' }>(
    endpoint: E,
    options: { company?: 'optional' },
    handler: (
      input: EndpointInput<E>,
      call: Call,
      identity: Identity,
    ) => Promise<EndpointOutput<E>>,
  ) {
    this.#register(endpoint, options, (c) => this.identify(c.req.raw), handler)
  }

  /** An endpoint for anybody, without an account. A test keeps the list of the ones there are. */
  open<E extends Endpoint & { access: 'anyone' }>(
    endpoint: E,
    handler: (input: EndpointInput<E>, call: Call) => Promise<EndpointOutput<E>>,
  ) {
    this.#register(endpoint, {}, async () => null, handler)
  }

  /**
   * What does not answer in JSON: the channels and the downloads. It belongs to a company too, which
   * goes in the address because there a browser cannot add a header. What fails once it has begun to
   * answer does not get here: whoever streams has to `report` it.
   */
  stream<Body extends z.ZodType | undefined = undefined>(
    { method, path }: (typeof streamRoutes)[number],
    options: RouteOptions & { body?: Body },
    handler: (c: ApiContext, context: OrgContext, body: Parsed<Body>) => Promise<Response>,
  ) {
    const sent = {
      access: 'company',
      params: undefined,
      query: undefined,
      body: options.body,
    } as const
    this.app.on(method, toRoutingPath(path), async (c) => {
      const [{ body }, context] = await this.#admit(c, sent, options.limit, () =>
        this.#enterAllowed(c, c.req.query(ORGANIZATION_QUERY), options),
      )
      return handler(c, context, body as Parsed<Body>)
    })
  }

  async #enterAllowed(
    c: ApiContext,
    organizationId: string | undefined,
    { permission }: RouteOptions,
  ): Promise<OrgContext> {
    const context = await this.enter(c.req.raw, organizationId)
    if (permission) requirePermission(context, permission)
    return context
  }

  /**
   * What every route does before its own work, always in this order. From a stranger nothing is read.
   * And what somebody can do is looked up when all they send has arrived: whoever takes their time to
   * send it does not keep an access that has been taken away meanwhile.
   */
  async #admit<E extends Pick<Endpoint, 'access' | 'params' | 'query' | 'body'>, Admitted>(
    c: ApiContext,
    { access, params, query, body }: E,
    limit: BodyLimit = BODY_LIMIT,
    admit: () => Promise<Admitted>,
  ): Promise<[EndpointInput<E>, Admitted]> {
    if (body && access !== 'anyone') await this.identify(c.req.raw)
    const sent = body && (await readJson(c.req.raw, limit))
    const admitted = await admit()
    const input = {
      params: params && check(params, c.req.param()),
      query: query && check(query, searchOf(c)),
      body: body && check(body, sent),
    }
    return [input as EndpointInput<E>, admitted]
  }

  #register<E extends Endpoint, Admitted>(
    endpoint: E,
    { limit, company }: { limit?: BodyLimit; company?: 'required' | 'optional' },
    admit: (c: ApiContext) => Promise<Admitted>,
    handler: (
      input: EndpointInput<E>,
      call: Call,
      admitted: Admitted,
    ) => Promise<EndpointOutput<E>>,
  ) {
    this.app.openAPIRegistry.registerPath(describe(endpoint, company))
    this.app.on(endpoint.method, toRoutingPath(endpoint.path), async (c) => {
      const [input, admitted] = await this.#admit(c, endpoint, limit, () => admit(c))
      const call: Call = {
        request: c.req.raw,
        address: addressOf(c.env, c.req.header('x-forwarded-for')),
        organizationId: (company && c.req.header(ORGANIZATION_HEADER)) || null,
        reply: (name, value) => c.header(name, value, { append: true }),
      }
      const output = await handler(input, call, admitted)
      return c.json(endpoint.response.parse(output) as object)
    })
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

/** From how OpenAPI writes a path, `/api/people/{personId}`, to how Hono does. */
const toRoutingPath = (path: string) => path.replace(/\{(\w+)\}/g, ':$1')

/** What comes twice stays as a list, and no format admits one: nobody guesses which of them counts. */
const searchOf = (c: ApiContext) =>
  Object.fromEntries(
    Object.entries(c.req.queries()).map(([key, all]) => [key, all?.length === 1 ? all[0] : all]),
  )

/** The value as its format leaves it, or the failure that says, field by field, what is wrong. */
export function check<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const { success, data, error } = schema.safeParse(value)
  if (success) return data
  const issues = error.issues.map(({ path, message }) => ({
    path: path.map((key) => (typeof key === 'number' ? key : String(key))),
    message,
  }))
  throw new ApiFailure('invalid', 'Hay datos que no son válidos.', issues)
}

const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } })
const failures = {
  400: 'Datos no válidos',
  401: 'Sin iniciar sesión',
  403: 'Sin permiso, o fuera de la empresa',
  404: 'No existe',
  409: 'Choca con otro cambio',
  429: 'Demasiados intentos',
}

function describe(endpoint: Endpoint, company: 'required' | 'optional' | undefined) {
  const { method, path, summary, params, query, body, response } = endpoint
  const organizationId = z.uuid().describe('La empresa para la que es la petición')
  const header = company === 'required' ? organizationId : organizationId.optional()
  return {
    method,
    path,
    summary,
    request: {
      ...(params && { params: params as z.ZodObject }),
      ...(query && { query: query as z.ZodObject }),
      ...(company && { headers: z.object({ [ORGANIZATION_HEADER]: header }) }),
      ...(body && { body: { required: true, ...json(body) } }),
    },
    responses: {
      200: { description: summary, ...json(response) },
      ...Object.fromEntries(
        Object.entries(failures).map(([status, description]) => [
          status,
          { description, ...json(ApiError) },
        ]),
      ),
    },
  }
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

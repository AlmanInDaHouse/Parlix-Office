import { PASSWORD_LENGTH, Role } from '@office/contracts/api'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { getCookies } from 'better-auth/cookies'
import { betterAuth } from 'better-auth/minimal'
import { createAccessControl } from 'better-auth/plugins/access'
import { organization } from 'better-auth/plugins/organization'
import type { Accounts } from '../db/accounts.ts'
import { report } from '../report.ts'
import { createLimits } from './limits.ts'
import { accountsSchema } from './tables.ts'

const BASE_PATH = '/api/auth'
const DAY = 86_400

export interface AuthOptions {
  accounts: Accounts
  /** Where the web lives: the only origin that can use the accounts and the start of every link. */
  webOrigin: string
  secret: string
}

/** Whose session it is. What they can do depends on the company and is decided in modules/org. */
export interface Identity {
  sessionId: string
  /** The company chosen last. It may be one that the person no longer belongs to. */
  activeOrganizationId: string | null
  user: { id: string; name: string; email: string; emailVerified: boolean }
}

export type Auth = ReturnType<typeof createAuth>

/**
 * Better Auth checks passwords and keeps sessions. The rest of the server does not see it: it asks
 * `identify` who is there, and only accounts/routes.ts passes requests to it.
 */
export function createAuth({ accounts, webOrigin, secret }: AuthOptions) {
  const options = {
    appName: 'Parlix Office',
    baseURL: webOrigin,
    basePath: BASE_PATH,
    trustedOrigins: [webOrigin],
    secret,
    database: drizzleAdapter(accounts.db, {
      provider: 'pg',
      schema: accountsSchema,
      transaction: true,
    }),
    emailAndPassword: {
      enabled: true,
      // A password is chosen with the mail already open, in links.ts. There, whoever types an address
      // that is not theirs cannot leave one ready for its owner to confirm.
      disableSignUp: true,
      requireEmailVerification: true,
      minPasswordLength: PASSWORD_LENGTH.min,
      maxPasswordLength: PASSWORD_LENGTH.max,
    },
    session: {
      expiresIn: 7 * DAY,
      // Never extended: reading does not write, and nothing says when each person was last here.
      disableSessionRefresh: true,
    },
    databaseHooks: {
      session: {
        // Where somebody signs in from and with what is not kept (section 12 of the brief).
        create: { before: async () => ({ data: { ipAddress: null, userAgent: null } }) },
      },
    },
    // Its limiter counts by address and route only. Ours, in limits.ts, counts by account as well.
    rateLimit: { enabled: false },
    advanced: {
      cookiePrefix: 'parlix',
      database: { generateId: 'uuid' },
      // Both are off by default outside production. http/origin.ts checks it too, for every route.
      disableOriginCheck: false,
      disableCSRFCheck: false,
    },
    plugins: [
      organization({
        // Its routes stay closed and its roles can do nothing, in case somebody opens one: they know
        // nothing of departments, and neither accept nor remove in the same transaction as our tables.
        allowUserToCreateOrganization: false,
        ac: createAccessControl({}),
        roles: Object.fromEntries(
          Role.options.map((role) => [role, createAccessControl({}).newRole({})]),
        ),
      }),
    ],
    telemetry: { enabled: false },
    // By itself it would write down all it had in its hands, such as the token of a session. What fails
    // comes out of here, and whoever asked reports it; the rest gets to the console through ours.
    onAPIError: { throw: true },
    logger: {
      level: 'error',
      log(_level, ...said: unknown[]) {
        const error = said.find((one) => one instanceof Error)
        if (error) report('Better Auth', error)
        else console.error('Better Auth:', said[0])
      },
    },
  } satisfies Parameters<typeof betterAuth>[0]
  const server = betterAuth(options)

  return {
    limits: createLimits(accounts, secret),
    cookie: getCookies(options).sessionToken,

    async identify({ headers }: Pick<Request, 'headers'>): Promise<Identity | null> {
      const cookie = headers.get('cookie')
      if (!cookie) return null
      const found = await server.api.getSession({ headers: new Headers({ cookie }) })
      if (!found) return null
      return {
        sessionId: found.session.id,
        activeOrganizationId: found.session.activeOrganizationId ?? null,
        user: {
          id: found.user.id,
          name: found.user.name,
          email: found.user.email,
          emailVerified: found.user.emailVerified,
        },
      }
    },

    /** Passes on a request that has already been checked. The answer is Better Auth's, in English. */
    pass(path: string, init: RequestInit = {}): Promise<Response> {
      return server.handler(new Request(`${webOrigin}${BASE_PATH}${path}`, init))
    },

    /** Every route Better Auth brings, open or not. For the test that checks the rest are closed. */
    routes: Object.values(server.api).flatMap((route) => routesOf(route as Partial<Route>)),
  }
}

interface Route {
  path: string
  options: { method: string | string[]; metadata?: { SERVER_ONLY?: boolean } }
}

function routesOf({ path, options }: Partial<Route>) {
  if (!path || !options || options.metadata?.SERVER_ONLY) return []
  return [options.method].flat().map((method) => ({ method, path: `${BASE_PATH}${path}` }))
}

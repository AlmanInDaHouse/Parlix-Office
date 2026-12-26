import { createHash } from 'node:crypto'
import { Role } from '@office/contracts/api'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { getCookies } from 'better-auth/cookies'
import { betterAuth } from 'better-auth/minimal'
import { createAccessControl } from 'better-auth/plugins/access'
import { organization } from 'better-auth/plugins/organization'
import { and, eq } from 'drizzle-orm'
import type { Accounts } from '../db/index.ts'
import { enqueueAccountMail } from '../outbox/index.ts'
import { createLimits } from './limits.ts'
import { alreadySignedUpMail, confirmationMail } from './mails.ts'
import { accountsSchema, user } from './tables.ts'

const BASE_PATH = '/api/auth'
const DAY = 86_400
export const PASSWORD_LENGTH = { min: 10, max: 128 }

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
 * Better Auth keeps passwords, sessions and confirmations. The rest of the server does not see it: it
 * asks `identify` who is there, and only accounts/routes.ts passes requests to it.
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
      requireEmailVerification: true,
      minPasswordLength: PASSWORD_LENGTH.min,
      maxPasswordLength: PASSWORD_LENGTH.max,
      onExistingUserSignUp: async ({ user: { id, email } }) => {
        const hour = new Date().toISOString().slice(0, 13)
        const mail = alreadySignedUpMail(email, `${webOrigin}/entrar`)
        await enqueueAccountMail(accounts, `already-signed-up:${id}:${hour}`, mail)
      },
    },
    emailVerification: {
      expiresIn: DAY,
      // Following the link proves the inbox, not who chose the password: that is asked afterwards.
      autoSignInAfterVerification: false,
      sendVerificationEmail: async ({ user: { email }, url, token }) => {
        const key = createHash('sha256').update(token).digest('hex')
        await enqueueAccountMail(accounts, `confirm:${key}`, confirmationMail(email, url))
      },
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
    logger: { level: 'error' },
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

    /**
     * An address nobody has confirmed belongs to nobody. Signing up again starts from scratch, so the
     * password of whoever typed it before is not left waiting for its owner to confirm it.
     */
    async forgetUnconfirmed(email: string) {
      await accounts.db
        .delete(user)
        .where(and(eq(user.email, email), eq(user.emailVerified, false)))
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

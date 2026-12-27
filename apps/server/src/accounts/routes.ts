import { type ApiErrorCode, endpoints } from '@office/contracts/api'
import { eq } from 'drizzle-orm'
import type { Accounts } from '../db/accounts.ts'
import { type Api, type Call, DONE } from '../http/api.ts'
import { ApiFailure } from '../http/failure.ts'
import { SafeError } from '../report.ts'
import type { Auth } from './auth.ts'
import { choosePassword, openAccountLink, passwordHashOf, sendAccountLink } from './links.ts'
import { session } from './tables.ts'

export interface AccountRoutesDependencies {
  auth: Auth
  accounts: Accounts
  webOrigin: string
}

/** Without a socket behind, everybody shares one count: when in doubt, the strict side. */
const addressOf = ({ address }: Call) => address ?? 'sin-direccion'
const pairOf = (call: Call, email: string) => `${addressOf(call)} ${email}`

/** The only routes of Better Auth that exist. Nothing else under /api/auth reaches it. */
export function accountRoutes(api: Api, { auth, accounts, webOrigin }: AccountRoutesDependencies) {
  const { limits } = auth

  api.open(endpoints.requestAccountLink, async ({ body: { email, next = null } }, call) => {
    await limits.count('mail/address', addressOf(call))
    await limits.count('mail/account', email)
    await sendAccountLink(accounts, webOrigin, { email, next })
    return DONE
  })

  api.open(endpoints.openAccountLink, ({ body }) => openAccountLink(accounts, body.token))

  api.open(endpoints.choosePassword, async ({ body }, call) => {
    const { email, next } = await choosePassword(accounts, body)
    await signIn(call, { email, password: body.password })
    return { next }
  })

  api.open(endpoints.signIn, async ({ body }, call) => {
    // From the narrowest to the widest: a place that is already stopped does not use up the attempts
    // of anybody else.
    await limits.count('sign-in/address', addressOf(call))
    await limits.count('sign-in/pair', pairOf(call, body.email))
    await limits.count('sign-in/account', body.email)
    await signIn(call, body)
    return DONE
  })

  api.signedIn(endpoints.signOut, {}, async (_input, call) => {
    const cookie = call.request.headers.get('cookie') ?? ''
    passCookies(await send(auth, call, '/sign-out', {}, { cookie }), call)
    return DONE
  })

  async function signIn(call: Call, credentials: { email: string; password: string }) {
    const { email } = credentials
    const checked = await passwordHashOf(accounts, email)
    const response = await send(auth, call, '/sign-in/email', credentials)
    // Checking a password takes a tenth of a second. If another one has been chosen meanwhile, that
    // closed every session but this one, which was not open yet.
    if ((await passwordHashOf(accounts, email)) !== checked) {
      const { token } = (await response.json()) as { token: string }
      await accounts.db.delete(session).where(eq(session.token, token))
      throw new ApiFailure(...WRONG)
    }
    await limits.forget('sign-in/pair', pairOf(call, email))
    passCookies(response, call)
  }
}

const WRONG: [ApiErrorCode, string] = [
  'unauthenticated',
  'El correo o la contraseña no son correctos.',
]
const FAILURES: Record<string, [ApiErrorCode, string]> = {
  INVALID_EMAIL_OR_PASSWORD: WRONG,
  // Nobody can choose a password before opening the mail. If one appears, it does not say so either.
  EMAIL_NOT_VERIFIED: WRONG,
}

async function send(
  auth: Auth,
  { request }: Call,
  path: string,
  body: object,
  headers: Record<string, string> = {},
) {
  const origin = request.headers.get('origin')
  const response = await auth.pass(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(origin && { origin }), ...headers },
    body: JSON.stringify(body),
  })
  if (response.ok) return response
  const { code = '' } = (await response.json().catch(() => ({}))) as { code?: string }
  const known = FAILURES[code]
  if (known) throw new ApiFailure(...known)
  throw new SafeError(`Better Auth responde ${response.status} ${code} a ${path}`)
}

function passCookies(response: Response, call: Call) {
  for (const cookie of response.headers.getSetCookie()) call.reply('set-cookie', cookie)
}

import { type ApiErrorCode, Done, endpoint } from '@office/contracts/api'
import * as z from 'zod'
import { type Api, type Call, DONE } from '../http/api.ts'
import { ApiFailure } from '../http/failure.ts'
import { type Auth, PASSWORD_LENGTH } from './auth.ts'

const CONFIRMED = '/entrar?correo=confirmado'
/** Without a socket behind, everybody shares one count: when in doubt, the strict side. */
const NOWHERE = 'sin-direccion'

const Email = z.email().max(254).toLowerCase()
/** A page of our web. `//other.site` and `/\other.site` are not: a browser takes them somewhere else. */
const Page = z
  .string()
  .max(200)
  .regex(/^\/(?![/\\])[^\s\\\p{Cc}]*$/u)
const callbackURL = Page.optional()

/** Not in packages/contracts yet, but written like the rest so that they can move there as they are. */
export const accountEndpoints = {
  signUp: endpoint({
    method: 'post',
    path: '/api/auth/sign-up/email',
    summary: 'Crea una cuenta. Hay que confirmar el correo antes de entrar',
    body: z.strictObject({
      name: z
        .string()
        .trim()
        .min(1)
        .max(120)
        // Control characters break lines; the others turn the direction of the text around.
        .regex(/^[^\p{Cc}\u202A-\u202E\u2066-\u2069]*$/u),
      email: Email,
      password: z.string().min(PASSWORD_LENGTH.min).max(PASSWORD_LENGTH.max),
      callbackURL,
    }),
    response: Done,
  }),
  sendConfirmation: endpoint({
    method: 'post',
    path: '/api/auth/send-verification-email',
    summary: 'Escribe otra vez el correo de confirmación',
    body: z.strictObject({ email: Email, callbackURL }),
    response: Done,
  }),
  signIn: endpoint({
    method: 'post',
    path: '/api/auth/sign-in/email',
    summary: 'Entra con correo y contraseña',
    body: z.strictObject({
      email: Email,
      password: z.string().min(1).max(PASSWORD_LENGTH.max),
    }),
    response: Done,
  }),
  signOut: endpoint({
    method: 'post',
    path: '/api/auth/sign-out',
    summary: 'Cierra esta sesión',
    response: Done,
  }),
}
/** It answers with a redirect: it is opened from a mail. */
export const CONFIRM_PATH = '/api/auth/verify-email'

/** The only routes of Better Auth that exist. Nothing else under /api/auth reaches it. */
export function accountRoutes(api: Api, auth: Auth) {
  const { limits } = auth

  api.open(accountEndpoints.signUp, async ({ body }, call) => {
    await limits.count('mail/address', call.address ?? NOWHERE)
    await limits.count('mail/account', body.email)
    await auth.forgetUnconfirmed(body.email)
    await send(auth, call, '/sign-up/email', {
      ...body,
      callbackURL: body.callbackURL ?? CONFIRMED,
    })
    return DONE
  })

  api.open(accountEndpoints.sendConfirmation, async ({ body }, call) => {
    await limits.count('mail/address', call.address ?? NOWHERE)
    await limits.count('mail/account', body.email)
    const page = body.callbackURL ?? CONFIRMED
    await send(auth, call, '/send-verification-email', { ...body, callbackURL: page })
    return DONE
  })

  api.open(accountEndpoints.signIn, async ({ body }, call) => {
    // The address goes first: once it is blocked, it can no longer use up the attempts of anybody.
    await limits.count('sign-in/address', call.address ?? NOWHERE)
    await limits.count('sign-in/account', body.email)
    const response = await send(auth, call, '/sign-in/email', body)
    await limits.forget('sign-in/account', body.email)
    passCookies(response, call)
    return DONE
  })

  api.signedIn(accountEndpoints.signOut, async (_input, call) => {
    const cookie = call.request.headers.get('cookie') ?? ''
    passCookies(await send(auth, call, '/sign-out', {}, { cookie }), call)
    return DONE
  })

  api.app.get(CONFIRM_PATH, async (c) => {
    const query = new URLSearchParams({ token: c.req.query('token') ?? '' })
    const response = await auth.pass(`/verify-email?${query}`)
    if (response.ok) return c.redirect(Page.catch(CONFIRMED).parse(c.req.query('callbackURL')))
    if (response.status >= 500) throw new Error(`Better Auth: ${response.status}`)
    const expired = (await codeOf(response)) === 'TOKEN_EXPIRED'
    return c.redirect(`/entrar?error=${expired ? 'enlace-caducado' : 'enlace-no-valido'}`)
  })
}

const FAILURES: Record<string, [ApiErrorCode, string]> = {
  INVALID_EMAIL_OR_PASSWORD: ['unauthenticated', 'El correo o la contraseña no son correctos.'],
  EMAIL_NOT_VERIFIED: [
    'forbidden',
    'Antes de entrar tienes que confirmar tu correo con el enlace del mensaje. Si no lo tienes, pide otro.',
  ],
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
  const code = await codeOf(response)
  const known = FAILURES[code]
  if (known) throw new ApiFailure(...known)
  throw new Error(`Better Auth responde ${response.status} ${code} a ${path}`)
}

async function codeOf(response: Response) {
  const body = (await response.json().catch(() => null)) as { code?: string } | null
  return body?.code ?? ''
}

function passCookies(response: Response, call: Call) {
  for (const cookie of response.headers.getSetCookie()) call.reply('set-cookie', cookie)
}

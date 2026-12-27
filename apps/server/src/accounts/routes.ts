import { type ApiErrorCode, endpoints } from '@office/contracts/api'
import { type Api, type Call, DONE } from '../http/api.ts'
import { ApiFailure } from '../http/failure.ts'
import type { Auth } from './auth.ts'

/** Without a socket behind, everybody shares one count: when in doubt, the strict side. */
const NOWHERE = 'sin-direccion'

/** The only routes of Better Auth that exist. Nothing else under /api/auth reaches it. */
export function accountRoutes(api: Api, auth: Auth) {
  const { limits } = auth

  api.open(endpoints.signIn, async ({ body }, call) => {
    // The address goes first: once it is blocked, it can no longer use up the attempts of anybody.
    await limits.count('sign-in/address', call.address ?? NOWHERE)
    await limits.count('sign-in/account', body.email)
    const response = await send(auth, call, '/sign-in/email', body)
    await limits.forget('sign-in/account', body.email)
    passCookies(response, call)
    return DONE
  })

  api.signedIn(endpoints.signOut, {}, async (_input, call) => {
    const cookie = call.request.headers.get('cookie') ?? ''
    passCookies(await send(auth, call, '/sign-out', {}, { cookie }), call)
    return DONE
  })
}

const FAILURES: Record<string, [ApiErrorCode, string]> = {
  INVALID_EMAIL_OR_PASSWORD: ['unauthenticated', 'El correo o la contraseña no son correctos.'],
  EMAIL_NOT_VERIFIED: ['unauthenticated', 'El correo o la contraseña no son correctos.'],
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

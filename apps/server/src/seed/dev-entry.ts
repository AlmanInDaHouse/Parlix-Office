import type { Auth } from '../accounts/index.ts'
import { ApiFailure } from '../http/failure.ts'
import type { createHttpApp } from '../http/server.ts'
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from './demo-accounts.ts'

export const DEV_ENTRY_PATH = '/api/dev/entrar'

const THIS_COMPUTER = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const ITS_NAMES = new Set(['127.0.0.1', 'localhost'])
/** Typed in the browser or followed from the terminal; not from a page of another site. */
const ON_PURPOSE = new Set(['none', 'same-origin'])

/**
 * A way in as Marta without typing anything, while there is no page to sign in. It uses the example
 * password that everybody knows and the same way in as the rest, so it opens nothing that the
 * password does not open already. Only main.ts adds it, and only with PARLIX_DEV_ENTRY.
 */
export function openDevEntry(
  app: ReturnType<typeof createHttpApp>,
  { auth, webOrigin }: { auth: Auth; webOrigin: string },
) {
  app.get(DEV_ENTRY_PATH, async (c) => {
    const isOurs =
      THIS_COMPUTER.has(c.env?.incoming?.socket.remoteAddress ?? '') &&
      ITS_NAMES.has(new URL(c.req.url).hostname) &&
      ON_PURPOSE.has(c.req.header('sec-fetch-site') ?? 'none')
    if (!isOurs) return c.notFound()

    const email = DEMO_ACCOUNTS.find(({ role }) => role === 'owner')?.email
    const response = await auth.pass('/sign-in/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: webOrigin },
      body: JSON.stringify({ email, password: DEMO_PASSWORD }),
    })
    if (!response.ok) {
      throw new ApiFailure(
        'not_found',
        'No se puede entrar como Marta: o su cuenta de ejemplo no existe, y la crea «pnpm demo:seed», o le han cambiado la contraseña.',
      )
    }
    for (const cookie of response.headers.getSetCookie()) {
      c.header('set-cookie', cookie, { append: true })
    }
    return c.redirect('/')
  })
}

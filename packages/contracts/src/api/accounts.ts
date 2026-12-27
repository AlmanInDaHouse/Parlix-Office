import * as z from 'zod'
import { Done, endpoint } from './endpoint.ts'

/** Long rather than odd: neither symbols nor capitals are asked for. */
export const PASSWORD_LENGTH = { min: 10, max: 128 } as const

const Email = z.email().max(254).toLowerCase()

/**
 * A page of this web, to go on to afterwards. `//other.site` and `/\other.site` are not one: a browser
 * takes them somewhere else.
 */
export const PagePath = z
  .string()
  .max(200)
  .regex(/^\/(?![/\\])[^\s\\\p{Cc}]*$/u)
export type PagePath = z.infer<typeof PagePath>

/**
 * What proves that somebody has opened a mail. It reaches our page after a `#`, which browsers keep
 * to themselves, and goes on in the body: in an address it would end up in a log.
 */
const token = z.string().regex(/^[\w-]{32,128}$/)

/**
 * There is one way to have a password: asking for a link and choosing it once the mail is open. It
 * serves for a new account and for a forgotten password. Whoever asks says nothing but the address,
 * because they may not be its owner.
 */
export const accountEndpoints = {
  requestAccountLink: endpoint({
    access: 'anyone',
    method: 'post',
    path: '/api/account/link',
    summary: 'Escribe un correo con un enlace para crear la cuenta o elegir otra contraseña',
    body: z.strictObject({ email: Email, next: PagePath.optional() }),
    /** The same whether or not the address has an account. Only whoever opens the mail finds out. */
    response: Done,
  }),
  openAccountLink: endpoint({
    access: 'anyone',
    method: 'post',
    path: '/api/account/link/open',
    summary: 'De quién es un enlace. Responde «not_found» si ya no vale. Mirarlo no lo gasta',
    body: z.strictObject({ token }),
    response: z.strictObject({
      email: z.email(),
      /** Null when there is no account yet, and then its name has to be asked for. */
      name: z.string().nullable(),
    }),
  }),
  choosePassword: endpoint({
    access: 'anyone',
    method: 'post',
    path: '/api/account/password',
    summary: 'Gasta el enlace: crea la cuenta, o le cambia la contraseña, y entra',
    body: z.strictObject({
      token,
      /** Only for a new account. The one that exists keeps its own. */
      name: z
        .string()
        .trim()
        .min(1)
        .max(120)
        // Control characters break lines; the others turn the direction of the text around.
        .regex(/^[^\p{Cc}\u202A-\u202E\u2066-\u2069]*$/u)
        .nullable(),
      password: z.string().min(PASSWORD_LENGTH.min).max(PASSWORD_LENGTH.max),
    }),
    /** What was asked for with the link, which may have been opened in another browser. */
    response: z.strictObject({ next: PagePath.nullable() }),
  }),
  signIn: endpoint({
    access: 'anyone',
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
    access: 'account',
    method: 'post',
    path: '/api/auth/sign-out',
    summary: 'Cierra esta sesión',
    response: Done,
  }),
}

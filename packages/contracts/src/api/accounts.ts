import * as z from 'zod'
import { Done, endpoint } from './endpoint.ts'

/** Long rather than odd: neither symbols nor capitals are asked for. */
export const PASSWORD_LENGTH = { min: 10, max: 128 } as const

const Email = z.email().max(254).toLowerCase()

/**
 * The page of this web where the link of a mail ends up. `//other.site` and `/\other.site` are not
 * one: a browser takes them somewhere else.
 */
const next = z
  .string()
  .max(200)
  .regex(/^\/(?![/\\])[^\s\\\p{Cc}]*$/u)
  .optional()

/** What can be done without having signed in. Whoever has one session signs out of it. */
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
      next,
    }),
    /** The same whether or not the address already had an account. */
    response: Done,
  }),
  sendConfirmation: endpoint({
    method: 'post',
    path: '/api/auth/send-verification-email',
    summary: 'Escribe otra vez el correo de confirmación',
    body: z.strictObject({ email: Email, next }),
    response: Done,
  }),
  signIn: endpoint({
    method: 'post',
    path: '/api/auth/sign-in/email',
    summary: 'Entra con correo y contraseña. Responde «unconfirmed» si falta confirmar el correo',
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

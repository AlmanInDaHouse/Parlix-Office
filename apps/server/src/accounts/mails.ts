import { composeMail } from '../outbox/index.ts'

const ONCE = 'El enlace vale una hora y sirve una sola vez.'

/**
 * Anyone can type somebody else's address, so these mails carry nothing that whoever asked has
 * written. Only here is it said whether the address has an account: to its owner, and to nobody else.
 */
export const newAccountMail = (to: string, url: string) =>
  composeMail({
    to,
    subject: 'Crea tu cuenta de Parlix Office',
    paragraphs: [
      'Hola:',
      'Se ha pedido una cuenta de Parlix Office para este correo. Con el enlace eliges tu contraseña y la cuenta queda creada.',
      ONCE,
    ],
    action: { label: 'Elegir mi contraseña', url },
    closing: 'Si no has sido tú, no hagas nada: sin este enlace no se crea ninguna cuenta.',
  })

export const anotherPasswordMail = (to: string, url: string) =>
  composeMail({
    to,
    subject: 'Elige otra contraseña de Parlix Office',
    paragraphs: [
      'Hola:',
      'Se ha pedido un enlace para entrar en Parlix Office con este correo, que ya tiene una cuenta. No ha cambiado nada en ella.',
      'Si no te acuerdas de la contraseña, con el enlace eliges otra. Al hacerlo se cierran las sesiones que tengas abiertas.',
      ONCE,
    ],
    action: { label: 'Elegir otra contraseña', url },
    closing: 'Si no has sido tú, no hagas nada: sin este enlace nadie puede cambiarla.',
  })

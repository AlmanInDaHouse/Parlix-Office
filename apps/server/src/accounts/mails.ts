import { composeMail } from '../outbox/index.ts'

/**
 * Anyone can type somebody else's address when signing up, so these mails carry nothing the person who
 * signed up has written: not even their name, which could be a message of its own.
 */
export const confirmationMail = (to: string, url: string) =>
  composeMail({
    to,
    subject: 'Confirma tu correo para entrar en Parlix Office',
    paragraphs: [
      'Hola:',
      'Se ha creado una cuenta en Parlix Office con este correo. Confírmalo y ya podrás entrar con la contraseña que elegiste.',
      'El enlace vale un día. Si creas la cuenta otra vez, vale solo el del último mensaje.',
    ],
    action: { label: 'Confirmar mi correo', url },
    closing: 'Si no has sido tú, no hagas nada: sin confirmar, esa cuenta no sirve.',
  })

export const alreadySignedUpMail = (to: string, url: string) =>
  composeMail({
    to,
    subject: 'Ya tienes una cuenta en Parlix Office',
    paragraphs: [
      'Hola:',
      'Alguien ha intentado crear una cuenta en Parlix Office con este correo, pero ya tienes una cuenta. No ha cambiado nada en ella.',
    ],
    action: { label: 'Entrar', url },
    closing: 'Si no has sido tú, no hagas nada: nadie ha entrado en tu cuenta.',
  })

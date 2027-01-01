import type { ReceivedMail } from '../../ports/inbox.ts'
import { isOneAddress } from '../../ports/mail.ts'

/** As long as an address can be. */
export const ADDRESS_MAX = 320

/** «auto-replied (vacaciones); reason=…» says `auto-replied`, whatever there is around. */
const firstWord = (value: string) =>
  /^\s*([a-z-]*)/i.exec(value.replace(/\([^()]*\)/g, ' '))?.[1]?.toLowerCase() ?? ''

const NOTICE = 'Es el aviso de un servidor de correo, y no lo ha escrito nadie.'
/** Who signs those notices. */
const SERVERS = ['mailer-daemon', 'postmaster']
const TO_MANY = ['bulk', 'list', 'junk']

/**
 * Why nobody has to answer a mail, for people, or null when somebody has. What a machine has sent is not answered:
 * two of them would write to each other without an end.
 */
export function whyUnanswered(
  { from, headers }: Pick<ReceivedMail, 'from' | 'headers'>,
  ours: string,
): string | null {
  const says = (name: string) => headers.get(name) ?? []
  const sender = addressOf(from)
  const isNotice =
    SERVERS.includes(sender.split('@')[0] ?? '') ||
    says('return-path').some((path) => path.replace(/\s/g, '') === '<>') ||
    says('content-type').some((type) => /^\s*multipart\/report\b/i.test(type))
  if (isNotice) return NOTICE
  if (!isOneAddress(sender) || sender.length > ADDRESS_MAX) {
    return 'No trae una dirección a la que contestar.'
  }
  if (sender === ours) return 'Viene de nuestra propia dirección.'
  if (says('auto-submitted').some((value) => firstWord(value) !== 'no')) {
    return 'Lo ha enviado una máquina, y no se contesta para no escribirse con ella sin fin.'
  }
  if (says('precedence').some((value) => TO_MANY.includes(firstWord(value)))) {
    return 'Es un envío a muchos a la vez, y no espera respuesta.'
  }
  return null
}

/** As addresses are compared. */
export const addressOf = (from: ReceivedMail['from']) => from?.email.trim().toLowerCase() ?? ''

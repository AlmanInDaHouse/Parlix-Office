import type { Letter } from '../ports/mail.ts'

/** What can leave the company. Only mail for now; each new way out adds its own `kind`. */
export interface OutgoingMessage extends Omit<Letter, 'messageId'> {
  kind: 'mail'
}

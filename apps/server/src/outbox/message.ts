/** What can leave the company. Only mail for now; each new way out adds its own `kind`. */
export interface OutgoingMessage {
  kind: 'mail'
  to: string
  subject: string
  text: string
  html: string
}

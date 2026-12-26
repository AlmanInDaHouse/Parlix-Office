/** What can leave the company. Only mail for now; each new way out adds its own `kind`. */
export interface OutgoingMessage {
  kind: 'mail'
  to: string
  subject: string
  text: string
  html: string
}

/** `uncertain`: it may or may not have left when the process died, so a person decides (ADR 003). */
export type OutgoingState = 'pending' | 'sending' | 'sent' | 'failed' | 'uncertain'

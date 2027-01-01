/** A mail about to leave. Its id travels in its headers: with it one can ask later whether it got there. */
export interface Letter {
  messageId: string
  /** One address, without a name. */
  to: string
  subject: string
  text: string
  html: string
  /** Who it is from. Without it, Parlix itself. */
  from?: { name: string; address: string }
  /** The mail that it answers and those before it, each with its `<>`. It says that a machine has written it. */
  answers?: { messageId: string; references: readonly string[] }
}

/**
 * One address and nothing else, because a person has read it: with a comma it would go to two, and with a name
 * in front it could say one and go to another. Which ones exist is for whoever takes it to say.
 */
export const isOneAddress = (text: string) => ONE_ADDRESS.test(text)
const ONE_ADDRESS = /^[^\s\p{C}<>()[\],;:"\\@]+@[^\s\p{C}<>()[\],;:"\\@]+$/u

/**
 * What is known after trying to send a mail. Only what has not left for sure can be tried again, so the last
 * two are never mixed up: when in doubt, it is `unknown`. `reason` is for people, in Spanish.
 */
export type Delivery =
  | { outcome: 'delivered' }
  /** They do not want it, and would say the same tomorrow. */
  | { outcome: 'refused'; reason: string }
  /** It has not left, and later it may. */
  | { outcome: 'postponed'; reason: string }
  /** It was cut half way: it may have got there or not. */
  | { outcome: 'unknown' }

/** Until its last word it is not a mail for anybody, so whatever is cut before has not left. */
export const CUT_BEFORE_LEAVING = {
  outcome: 'postponed',
  reason: 'Se cortó antes de que saliera.',
} as const satisfies Delivery

/** Where mail goes out. It does not throw: what goes wrong is an answer too. */
export interface MailPort {
  send(
    letter: Letter,
    options: {
      /** Leaves it there, wherever it is. */
      signal: AbortSignal
      /** The last word, when all that is missing is what turns it into a mail: if it fails, it does not leave. */
      confirm: () => Promise<void>
    },
  ): Promise<Delivery>
  /**
   * Whether a mail tried at that time got there, asked to whoever receives them. Null when there is no
   * way to tell: not finding it is only an answer if it could not have been lost since.
   */
  hasArrived(messageId: string, triedAt: Date): Promise<boolean | null>
}

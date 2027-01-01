/** That a mail is there, before opening it. */
export interface Envelope extends Pick<ReceivedMail, 'messageId' | 'from' | 'subject'> {
  /** As whoever keeps it calls it. */
  id: string
  /** Everybody it is for, whichever way they were put. */
  to: string[]
  /** When it got there, by the clock of whoever keeps it. */
  at: Date
}

/** A mail from outside, as it came. Nothing in it has been looked at: whoever wrote it could write whatever they liked. */
export interface ReceivedMail {
  /** Without its `<>`. Empty when it does not have any. */
  messageId: string
  from: { name: string; email: string } | null
  subject: string
  /** What it says as text and as a page. Most bring both, and some only one. */
  text: string
  html: string
  /** They are named and never asked for. */
  attachments: { name: string; bytes: number }[]
  /** In lower case, each with everything that it says. */
  headers: ReadonlyMap<string, readonly string[]>
}

/**
 * What has come. When it cannot be opened, it says why for people, in Spanish, and brings what was written outside:
 * it is a mail all the same, and somebody has to get to know.
 */
export interface Opened {
  mail: ReceivedMail
  problem: string | null
}

/**
 * Where the mail of clients comes in. It only looks: it neither deletes nor marks anything, because whoever keeps
 * it is for everybody to look at. What goes wrong is thrown, and whoever looks tries again.
 */
export interface InboxPort {
  /** Changes when anything comes in, and costs next to nothing to ask. */
  mark(signal: AbortSignal): Promise<string>
  /** What has come since then, from the oldest to the newest. */
  since(at: Date, signal: AbortSignal): Promise<Envelope[]>
  open(envelope: Envelope, signal: AbortSignal): Promise<Opened>
}

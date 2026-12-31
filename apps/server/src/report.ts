import { DrizzleQueryError } from 'drizzle-orm'
import { ZodError } from 'zod'

/** With a message of ours that says nothing of what a company has, so it can be written down. */
export class SafeError extends Error {}

/**
 * For the console: what has failed, where and with which code, and never with what data. The message of an
 * error is left out unless it is ours, because it says more than it seems: that of a query, everything it
 * was given, such as a mail with its link; those of Postgres and of the parsers, what they did not like.
 *
 * It does not fail, whatever it is given: whoever is telling that something went wrong has more to do.
 */
export function describe(error: unknown): string {
  try {
    return [...reasonsOf(error)].map(describeOne).join('\n  Por: ')
  } catch {
    return 'un error que no se deja leer'
  }
}

export const report = (what: string, error: unknown) => console.error(`${what}: ${describe(error)}`)

/**
 * For what is done again until it works, and is asked for again when it does. Most of it passes in a moment
 * and nobody has to know; what does not, like a full disk, somebody has to put right: it is said again every
 * few minutes, for as long as it lasts.
 */
export function complainer(what: string) {
  let next: number | undefined
  return (error: unknown) => {
    const now = performance.now()
    next ??= now + 10_000
    if (now < next) return
    next = now + 5 * 60_000
    report(what, error)
  }
}

/** An error and what is behind it. Some go round in circles. */
export function* reasonsOf(error: unknown) {
  for (let depth = 0; depth < 5; depth++) {
    yield error
    if (!(error instanceof Error) || error.cause === undefined) return
    error = error.cause
  }
}

/** What Postgres says about where it was. They are names of ours: the columns of a file would not be. */
const FACTS = ['code', 'table', 'column', 'constraint']
const NAME = /^\w{1,63}$/
/** As in ENOENT, EAI_AGAIN or ERR_INVALID_URL. Any other word may be of anybody. */
const CODE = /^(ERR_[A-Z\d_]+|E[A-Z]+|[A-Z]+(_[A-Z]+)+)$/
const WRITTEN_IN_THE_QUERY = /'(?:[^']|'')*'|(?<![\w$])\d+/g
const FRAME = /^\s+at .*(:\d+:\d+|<anonymous>|index \d+)\)?$/

function describeOne(error: unknown) {
  if (!(error instanceof Error)) return `algo que no es un error (${typeof error})`
  const itsName = error.constructor?.name || 'Error'
  const isOfPostgres = itsName === 'DatabaseError'
  const facts = Object.entries(error)
    .filter(([name]) => (isOfPostgres ? FACTS.includes(name) : name === 'code'))
    .filter(([, value]) => typeof value === 'string' && (isOfPostgres ? NAME : CODE).test(value))
    .map(([name, value]) => `${name} ${value}`)
  const kind = facts.length > 0 ? `${itsName} (${facts.join(', ')})` : itsName
  return [
    error instanceof SafeError ? `${kind}: ${error.message}` : kind,
    // With $1 where the data goes.
    ...(error instanceof DrizzleQueryError
      ? [`    ${error.query.replace(WRITTEN_IN_THE_QUERY, '…').replace(/\s+/g, ' ').trim()}`]
      : []),
    ...(error instanceof ZodError ? new Set(error.issues.slice(0, 5).map(howItIs)) : []),
    ...framesOf(error),
  ].join('\n')
}

/** And how deep, but not under which name. Zod does not say which ones are ours: one may be «Marta». */
const howItIs = ({ code, path }: ZodError['issues'][number]) =>
  `    ${code} en ${path.map(() => '…').join(' › ') || 'el conjunto'}`

/**
 * Where it was. Before that, the stack says the message again, and some of its lines may look like a place.
 * If it is not the same message, because somebody has changed it, only what comes last is sure to be one.
 */
function framesOf({ message, stack }: Error) {
  // Some libraries take it away from theirs.
  if (typeof stack !== 'string') return []
  const start = message ? stack.indexOf(message) : -1
  if (start >= 0)
    return stack
      .slice(start + message.length)
      .split('\n')
      .filter(isFrame)
  const lines = stack.split('\n')
  return lines.slice(lines.findLastIndex((line) => !isFrame(line)) + 1)
}
const isFrame = (line: string) => FRAME.test(line)

import { DrizzleQueryError } from 'drizzle-orm'
import { ZodError } from 'zod'

/** With a message of ours that says nothing of what a company has, so it can be written down. */
export class SafeError extends Error {}

/**
 * For the console: what has failed, where and with which code, and never with what data. The message of an
 * error is left out unless it is ours, because it says more than it seems: that of a query, everything it
 * was given, such as a mail with its link; those of Postgres and of the parsers, what they did not like.
 */
export function describe(error: unknown): string {
  return [...reasonsOf(error)].map(describeOne).join('\n  Por: ')
}

export const report = (what: string, error: unknown) => console.error(`${what}: ${describe(error)}`)

/** An error and what is behind it. Some go round in circles. */
export function* reasonsOf(error: unknown) {
  for (let depth = 0; depth < 5; depth++) {
    yield error
    if (!(error instanceof Error) || error.cause === undefined) return
    error = error.cause
  }
}

/** What the system and Postgres say about where it was: names, and no data. */
const FACTS = ['code', 'table', 'column', 'constraint']
const NAME = /^[\w.-]{1,63}$/
const FRAME = /^\s+at .*(:\d+:\d+|<anonymous>|index \d+)\)?$/

function describeOne(error: unknown) {
  if (!(error instanceof Error)) return `algo que no es un error (${typeof error})`
  const facts = Object.entries(error)
    .filter(
      ([name, value]) => FACTS.includes(name) && typeof value === 'string' && NAME.test(value),
    )
    .map(([name, value]) => `${name} ${value}`)
  const kind =
    facts.length > 0 ? `${error.constructor.name} (${facts.join(', ')})` : error.constructor.name
  return [
    error instanceof SafeError ? `${kind}: ${error.message}` : kind,
    // With $1 where the data goes.
    ...(error instanceof DrizzleQueryError
      ? [`    ${error.query.replace(/\s+/g, ' ').trim()}`]
      : []),
    ...(error instanceof ZodError ? error.issues.slice(0, 5).map(whereItIs) : []),
    ...framesOf(error),
  ].join('\n')
}

const whereItIs = ({ code, path }: ZodError['issues'][number]) =>
  `    ${code} en ${path.map((part) => (NAME.test(String(part)) ? String(part) : '…')).join(' › ') || 'el conjunto'}`

/**
 * Where it was. Before that, the stack says the message again, and some of its lines may look like a place.
 * If it is not the same message, because somebody has changed it, only what comes last is sure to be one.
 */
function framesOf({ message, stack = '' }: Error) {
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

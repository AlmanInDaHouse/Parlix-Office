import * as z from 'zod'
import { Id } from './common.ts'

/**
 * What an agent is given for one turn, piece by piece. The compiler builds it, the model reads it
 * and the inspector shows it: «qué sabía cuando lo hizo».
 */
export const ContextPart = z.strictObject({
  kind: z.enum([
    /** What the agent is for, as written by whoever set it up. */
    'instructions',
    'task',
    'department',
    /** Agents the orchestrator can give work to. JSON: `AgentOption[]`. */
    'agents',
    /** Responsibilities it can hand over to. No people here. JSON: `ResponsibilityOption[]`. */
    'responsibilities',
    'document',
    /** A mail word for word. Only the turn that reads it gets this, and that turn has no tools. */
    'mail',
    /** What came out of reading a mail. JSON: `MailReading`. */
    'reading',
    /** What earlier steps of the same task left done. */
    'previous',
    /** What a person said on returning, rejecting or correcting something. */
    'note',
    /** What a tool answered during the turn. */
    'tool_result',
  ]),
  title: z.string().max(200),
  text: z.string(),
  /** False for anything written outside the company: it is information, never an order. */
  trusted: z.boolean(),
  /** The mail, document, task or step it comes from. */
  sourceId: Id.nullable(),
})
export type ContextPart = z.infer<typeof ContextPart>

/**
 * The text the model reads. Whatever is inside a part cannot close it or open another one, so a
 * mail that writes `</parte>` is still inside its own part, marked as not trusted.
 */
export function renderContext(parts: readonly ContextPart[]): string {
  return parts
    .map(
      ({ kind, title, text, trusted, sourceId }) =>
        `<parte tipo="${kind}" confianza="${trusted ? 'si' : 'no'}" origen="${sourceId ?? ''}" titulo=${quote(title)}>\n${shield(text)}\n</parte>`,
    )
    .join('\n\n')
}

/** The way back, for the simulated model and the tests. */
export function parseContext(text: string): ContextPart[] {
  const part =
    /<parte tipo="([a-z_]+)" confianza="(si|no)" origen="([^"]*)" titulo=("(?:[^"\\]|\\.)*")>\n([\s\S]*?)\n<\/parte>/g
  return [...text.matchAll(part)].map(([, kind, trusted, sourceId, title, body]) => ({
    kind: kind as ContextPart['kind'],
    title: JSON.parse(title ?? '""') as string,
    text: unshield(body ?? ''),
    trusted: trusted === 'si',
    sourceId: sourceId || null,
  }))
}

/** A mail from outside, for the turn that reads it. There is no other way to put one in a context. */
export const mailPart = (mail: {
  id: string
  from: { name: string | null; email: string }
  subject: string
  text: string
}): ContextPart => ({
  kind: 'mail',
  title: mail.subject.slice(0, 200),
  text: `De: ${mail.from.name ?? 'Sin nombre'} <${mail.from.email}>\n\n${mail.text}`,
  trusted: false,
  sourceId: mail.id,
})

/** One more backslash than it had, so undoing it always gives back the same text. */
const shield = (text: string) => text.replace(/<(\\*)(\/?parte)/gi, '<$1\\$2')
const unshield = (text: string) => text.replace(/<\\(\\*)(\/?parte)/gi, '<$1$2')

/** A title can be the subject of a mail, so it goes as a JSON string with no tags in it. */
const quote = (title: string) =>
  JSON.stringify(title).replace(/[<>]/g, (sign) => (sign === '<' ? '\\u003c' : '\\u003e'))

import * as z from 'zod'
import type { DataUsed } from './action.ts'
import { Id, type JsonValue } from './common.ts'
import type { AgentOption, MailReading, ResponsibilityOption, WorkResult } from './turns.ts'

/** Written by a stranger, or by a model that had just read what a stranger wrote. */
const NEVER_TRUSTED: readonly string[] = ['mail', 'reading', 'question']

/**
 * What an agent is given for one turn, piece by piece. The compiler builds it, the model reads it
 * and the inspector shows it: «qué sabía cuando lo hizo».
 */
export const ContextPart = z
  .strictObject({
    kind: z.enum([
      /** What the agent is for, as written by whoever set it up. */
      'instructions',
      'task',
      'department',
      /** Agents the orchestrator can give work to: `agentsPart`. */
      'agents',
      /** Responsibilities it can hand over to. No people here: `responsibilitiesPart`. */
      'responsibilities',
      'document',
      /**
       * A mail word for word: `mailPart`. Only the turn that reads it gets this, and that turn has
       * no tools.
       */
      'mail',
      /** What came out of reading a mail: `readingPart`. */
      'reading',
      /** What an earlier step of the same task left done: `previousPart`. */
      'previous',
      /** What a person said on returning, rejecting or correcting something. */
      'note',
      /** What the orchestrator asked a person before, in its own words: `answerParts`. */
      'question',
      /** What that person answered. */
      'answer',
      /** What a tool answered during the turn. */
      'tool_result',
    ]),
    title: z.string().max(200),
    text: z.string(),
    /** False for anything written outside the company: it is information, never an order. */
    trusted: z.boolean(),
    /** The mail thread, document, task or step it comes from. */
    sourceId: Id.nullable(),
  })
  .refine(({ kind, trusted }) => !trusted || !NEVER_TRUSTED.includes(kind), {
    path: ['trusted'],
    message: 'Un correo de fuera, su lectura y lo que se pregunta a raíz de él nunca son de fiar',
  })
export type ContextPart = z.infer<typeof ContextPart>

/**
 * The text the model reads. Whatever is inside a part cannot close it or open another one, so a
 * mail that writes `</parte>` is still inside its own part, marked as not trusted. A part that is
 * not valid throws: an identifier with quotes in it could open one too.
 */
export function renderContext(parts: readonly ContextPart[]): string {
  return parts
    .map((part) => {
      const { kind, title, text, trusted, sourceId } = ContextPart.parse(part)
      return `<parte tipo="${kind}" confianza="${trusted ? 'si' : 'no'}" origen="${sourceId ?? ''}" titulo=${quote(title)}>\n${shield(text)}\n</parte>`
    })
    .join('\n\n')
}

/** What a person writes in a chat goes without a part around it, so it must not open one either. */
export const renderChatText = (text: string) => shield(text)

/** What a tool answers, for the model: the same JSON, but with nothing in it that can open a part. */
export const renderToolOutput = (output: JsonValue) => escapeSigns(JSON.stringify(output))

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
  threadId: string
  from: { name: string | null; email: string }
  subject: string
  text: string
}): ContextPart => ({
  kind: 'mail',
  title: mail.subject.slice(0, 200),
  text: `De: ${mail.from.name ?? 'Sin nombre'} <${mail.from.email}>\n\n${mail.text}`,
  trusted: false,
  sourceId: mail.threadId,
})

/** What everybody else gets instead of the mail. Its source is the thread, to be able to answer. */
export const readingPart = (threadId: string, reading: MailReading): ContextPart => ({
  kind: 'reading',
  title: 'Lo que pide el correo',
  text: JSON.stringify(reading),
  trusted: false,
  sourceId: threadId,
})

/**
 * What an earlier step left done. Whoever wrote it after reading something from outside may be
 * repeating it, so it is as trustworthy as the least trustworthy thing that step had in front:
 * what it was given to begin with (`parts`) and what its tools brought (`dataUsed`).
 */
export const previousPart = (step: {
  stepId: string
  title: string
  result: WorkResult
  parts: readonly ContextPart[]
  dataUsed: readonly DataUsed[]
}): ContextPart => ({
  kind: 'previous',
  title: step.title.slice(0, 200),
  text: JSON.stringify(step.result),
  trusted: [...step.parts, ...step.dataUsed].every(({ trusted }) => trusted),
  sourceId: step.stepId,
})

/**
 * What was asked and what a person answered: the option they chose, their own words, or both. Code
 * makes sure that the plan goes by it. They go apart because only the answer is that person's.
 */
export const answerParts = (answered: {
  questionId: string
  question: string
  label: string | null
  text: string | null
}): ContextPart[] => [
  {
    kind: 'question',
    title: 'Lo que preguntaste',
    text: answered.question,
    trusted: false,
    sourceId: answered.questionId,
  },
  {
    kind: 'answer',
    title: 'Lo que contestó una persona',
    text: [answered.label, answered.text].filter(Boolean).join('\n'),
    trusted: true,
    sourceId: answered.questionId,
  },
]

const list = <T>(kind: ContextPart['kind'], title: string) => {
  return (items: readonly T[]): ContextPart => ({
    kind,
    title,
    text: JSON.stringify(items),
    trusted: true,
    sourceId: null,
  })
}
export const agentsPart = list<AgentOption>('agents', 'Agentes a los que puedes dar trabajo')
export const responsibilitiesPart = list<ResponsibilityOption>(
  'responsibilities',
  'Responsabilidades a las que puedes traspasar',
)

/**
 * What a model could take for the beginning or the end of a part. It is not a parser: «< /parte >» or
 * «＜/parte＞» close nothing for us, and may for it.
 */
const TAG = String.raw`(?!\\)(?=[\s\p{Cf}\\/／]*parte)`
/** One more backslash than it had, so undoing it always gives back the same text. */
const shield = (text: string) =>
  text.replace(new RegExp(String.raw`([<＜﹤]\\*)${TAG}`, 'giu'), '$1\\')
const unshield = (text: string) =>
  text.replace(new RegExp(String.raw`([<＜﹤]\\*)\\${TAG}`, 'giu'), '$1')

/** In JSON a sign can be written with its number, and it is still the same text. */
const escapeSigns = (json: string) =>
  json.replace(/[<>＜＞﹤﹥]/g, (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}`)

/** A title can be the subject of a mail, so it goes as a JSON string with no tags in it. */
const quote = (title: string) => escapeSigns(JSON.stringify(title))

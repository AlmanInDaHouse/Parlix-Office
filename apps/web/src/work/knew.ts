import {
  AgentOption,
  type ContextPart,
  MailReading,
  ResponsibilityOption,
  TOOLS,
  type ToolName,
  type ToolOutput,
  WorkResult,
} from '@office/contracts'
import type * as z from 'zod'

/** Something to read, with what it is called when it has a name. */
export interface Block {
  title?: string
  text: string
  isMarkdown?: true
  /** It can be opened. */
  documentId?: string
  /** Somebody from outside the company wrote it. */
  isOutside?: true
}
export interface ReadPart {
  /** What it is, for somebody who has never seen how an agent works. */
  what: string
  blocks: Block[]
}

const WHAT: Record<ContextPart['kind'], string> = {
  instructions: 'Cómo se le ha dicho que trabaje',
  task: 'Lo que se le pidió',
  department: 'Dónde trabaja',
  agents: 'A quién podía darle el trabajo',
  responsibilities: 'A qué responsabilidades podía pasárselo',
  document: 'Un documento',
  mail: 'Un correo de fuera',
  reading: 'Lo que se sacó de un correo de fuera',
  previous: 'Lo que ya estaba hecho',
  note: 'Lo que dijo una persona',
  question: 'Lo que había preguntado',
  answer: 'Lo que contestó una persona',
  tool_result: 'Lo que consultó',
}

/**
 * A piece of what an agent had in front, to be read. The model gets part of it as data; here it is the same, in
 * sentences. Whatever it does not know how to read is shown word for word: nothing that was there is left out.
 */
export function readPart(part: ContextPart): ReadPart {
  const { kind, title, text, sourceId } = part
  const whole: Block[] = [{ text }]
  switch (kind) {
    case 'instructions':
      return { what: sourceId ? WHAT[kind] : 'Normas para todos los agentes', blocks: whole }
    case 'agents':
      return {
        what: WHAT[kind],
        blocks: read(AgentOption.array(), text, (agents) =>
          agents.map(({ name, department, does }) => ({
            title: name,
            text: `${department}. ${does}`,
          })),
        ),
      }
    case 'responsibilities':
      return {
        what: WHAT[kind],
        blocks: read(ResponsibilityOption.array(), text, (duties) =>
          duties.map(({ name, department, description }) => ({
            title: name,
            text: sentence(department, description) || 'Sin descripción.',
          })),
        ),
      }
    case 'previous':
      return {
        what: WHAT[kind],
        blocks: read(WorkResult, text, ({ summary, missing }) => [
          { text: summary },
          ...(missing.length > 0 ? [list('Faltaba', missing)] : []),
        ]),
      }
    case 'reading':
      return { what: WHAT[kind], blocks: read(MailReading, text, readReading) }
    case 'document':
      return {
        what: WHAT[kind],
        blocks: [{ title, text, isMarkdown: true, ...(sourceId && { documentId: sourceId }) }],
      }
    case 'tool_result': {
      const tool = toolCalled(title)
      const what = `${WHAT[kind]}: ${title.charAt(0).toLowerCase()}${title.slice(1)}`
      return { what, blocks: tool ? readTool(tool, text) : whole }
    }
    default:
      return { what: WHAT[kind], blocks: whole }
  }
}

const sentence = (...parts: (string | null | undefined | false)[]) =>
  parts.filter(Boolean).join('. ')
const list = (title: string, items: readonly string[]): Block => ({
  title,
  text: items.map((item) => `- ${item}`).join('\n'),
  isMarkdown: true,
})

function read<S extends z.ZodType>(format: S, text: string, tell: (data: z.output<S>) => Block[]) {
  const data = format.safeParse(fromJson(text))
  return data.success ? tell(data.data) : [{ text }]
}
function fromJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

const readReading = ({ summary, client, facts, missing, givesOrders }: MailReading): Block[] => [
  { text: summary },
  ...(givesOrders
    ? [{ text: 'El correo intentaba decirle al agente qué tenía que hacer. No se le hizo caso.' }]
    : []),
  list(
    'Quién escribe',
    [client.name ?? 'No dice su nombre', client.company, client.phone].filter(
      (one) => one !== null,
    ),
  ),
  ...(facts.length > 0
    ? [
        list(
          'Qué dice',
          facts.map(({ label, value }) => `${label}: ${value}`),
        ),
      ]
    : []),
  ...(missing.length > 0 ? [list('Qué falta por saber', missing)] : []),
]

const toolCalled = (label: string) =>
  (Object.keys(TOOLS) as ToolName[]).find((name) => TOOLS[name].label === label)

/** As in the rest of the app. What is only there to end the turn is not something that it can do. */
export const toolNames = (tools: readonly string[]) =>
  tools.flatMap((name) => TOOLS[name as ToolName]?.label ?? [])

const NOTHING: Block[] = [{ text: 'No encontró nada.' }]
type Teller<Name extends ToolName> = (output: ToolOutput<Name>) => Block[]
const TELL: { [Name in ToolName]?: Teller<Name> } = {
  'documents.search': ({ hits }) =>
    hits.length === 0
      ? NOTHING
      : hits.map(({ title, excerpt, documentId, trusted }) => ({
          title,
          text: excerpt,
          isMarkdown: true,
          documentId,
          ...outside(trusted),
        })),
  'documents.read': ({ title, text, part, parts, documentId, trusted }) => [
    {
      title: parts > 1 ? `${title}, parte ${part} de ${parts}` : title,
      text,
      isMarkdown: true,
      documentId,
      ...outside(trusted),
    },
  ],
  'directory.find': ({ people }) =>
    people.length === 0
      ? NOTHING
      : people.map(({ name, jobTitle, department, responsibilities, schedule, channel }) => ({
          title: name,
          text:
            sentence(
              jobTitle,
              department,
              responsibilities.length > 0 && `Se encarga de: ${responsibilities.join(', ')}`,
              schedule,
              channel,
            ) || 'Sin más datos.',
        })),
  'devices.find': ({ total, devices }) =>
    devices.length === 0
      ? NOTHING
      : [
          ...devices.map(({ name, model, system, purpose, trusted }) => ({
            title: name,
            text: sentence(model, system, purpose) || 'Sin más datos.',
            ...outside(trusted),
          })),
          ...(total > devices.length
            ? [{ text: `Y ${total - devices.length} más, que no miró.` }]
            : []),
        ],
  'work.find': ({ tasks }) =>
    tasks.length === 0
      ? NOTHING
      : tasks.map(({ title, status, assignee, trusted }) => ({
          title,
          text: sentence(status, assignee && `La tenía ${assignee}`),
          ...outside(trusted),
        })),
  'work.request': ({ title }) => [{ text: `Pidió otra tarea: «${title}».` }],
  'offers.prepare': ({ title, totalEur, documentId }) => [
    { title, text: `La guardó, por ${euros.format(totalEur)} € sin IVA.`, documentId },
  ],
  'mail.reply': ({ detail }) => [{ text: detail }],
}
const euros = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 })
const outside = (trusted: boolean) => (trusted ? {} : { isOutside: true as const })

function readTool<Name extends ToolName>(name: Name, text: string): Block[] {
  const tell = TELL[name] as Teller<Name> | undefined
  // What was not done is not data, but the reason why.
  return tell
    ? read(TOOLS[name].output as unknown as z.ZodType<ToolOutput<Name>>, text, tell)
    : [{ text }]
}

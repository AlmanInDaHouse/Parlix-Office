import {
  type AgentOption,
  agentsPart,
  answerParts,
  type ContextPart,
  type DataUsed,
  FINISH_TOOL,
  type MailReading,
  mailPart,
  previousPart,
  type ResponsibilityOption,
  readingPart,
  responsibilitiesPart,
  type StructuredTurn,
  TOOLS,
  ToolName,
  type WorkResult,
} from '@office/contracts'
import { asc, count, eq, inArray, sql } from 'drizzle-orm'
import { isUuid, type OrgTx } from '../../db/index.ts'
import { type ToolRun, tidy, tidyLine } from '../knowledge/index.ts'
import { listDepartmentCards } from '../org/index.ts'
import { nameOfDepartment } from './departments.ts'
import { houseRules } from './house-rules.ts'
import { effectiveLimits } from './limits.ts'
import { type CallableTool, readByModel, type ToolResult } from './model/call.ts'
import { inSpanish } from './order.ts'
import { readLevels } from './policy.ts'
import { agent, stepContext, stepContextPart } from './tables.ts'

/** One piece of what an agent is given, with what it was made from. */
export interface ContextPiece {
  part: ContextPart
  /** They count as used by whoever gets it. And whoever may not open one of them does not see it. */
  dataUsed: readonly DataUsed[]
}

// What a turn can be about ------------------------------------------------------------------------

/** What is asked for. When an agent asks for it, with all that this agent had in front. */
export const taskPiece = (task: {
  id: string
  title: string
  text: string
  trusted: boolean
  dataUsed: readonly DataUsed[]
}): ContextPiece => ({
  part: {
    kind: 'task',
    title: task.title.slice(0, 200),
    text: task.text,
    trusted: task.trusted,
    sourceId: task.id,
  },
  dataUsed: task.dataUsed,
})

/** A mail word for word, for the turn that reads it. What people would not see in it is not there. */
export const mailPiece = (mail: Parameters<typeof mailPart>[0]): ContextPiece => {
  // The sender too: it is theirs to write, like the rest.
  const { name, email } = mail.from
  const from = { name: tidyLine(name ?? '') || null, email: tidyLine(email) }
  return {
    part: mailPart({ ...mail, from, subject: tidyLine(mail.subject), text: tidy(mail.text) }),
    dataUsed: [mailData(mail.threadId, from.name)],
  }
}

/** What everybody else gets instead of the mail. */
export const readingPiece = (threadId: string, reading: MailReading): ContextPiece => ({
  part: readingPart(threadId, reading),
  dataUsed: [mailData(threadId, tidyLine(reading.client.name ?? reading.client.company ?? ''))],
})

const mailData = (threadId: string, from: string | null): DataUsed => ({
  kind: 'mail',
  id: threadId,
  label: `Correo de ${from || 'un cliente'}`.slice(0, 200),
  sensitivity: 'sensitive',
  trusted: false,
})

/** What an earlier step left done. It brings along all that was in front of whoever did it. */
export const previousPiece = (step: {
  stepId: string
  title: string
  result: WorkResult
  pieces: readonly ContextPiece[]
}): ContextPiece => {
  const dataUsed = dataOf(step.pieces)
  const parts = step.pieces.map(({ part }) => part)
  return { part: previousPart({ ...step, parts, dataUsed }), dataUsed }
}

/** What a person said on returning, rejecting or correcting something. */
export const notePiece = (note: { sourceId: string; text: string }): ContextPiece => ({
  part: { kind: 'note', title: 'Lo que dijo una persona', trusted: true, ...note },
  dataUsed: [],
})

/**
 * What was wrong with how it answered the first time, for the second. It is an order, so it is made of our
 * words and of none of its own: it may have been repeating somebody from outside.
 */
export const correctionPiece = (title: string, text: string): ContextPiece => ({
  part: { kind: 'instructions', title, text, trusted: true, sourceId: null },
  dataUsed: [],
})

export const answerPieces = (answered: Parameters<typeof answerParts>[0]): ContextPiece[] =>
  answerParts(answered).map((part) => ({ part, dataUsed: [] }))

/** A document that has to be in front from the start, such as the offer that somebody reviews. */
export const documentPiece = ({
  output: { documentId, title, text, trusted },
  dataUsed,
}: ToolRun<'documents.read'>): ContextPiece => ({
  part: { kind: 'document', title: title.slice(0, 200), text, trusted, sourceId: documentId },
  dataUsed,
})

/** What a tool has answered in this turn, or why it was not done, as the model gets to read it. */
export const toolResultPiece = (
  result: ToolResult,
  dataUsed: readonly DataUsed[],
): ContextPiece => {
  const tool = ToolName.safeParse(result.tool)
  return {
    part: {
      kind: 'tool_result',
      title: tool.success ? TOOLS[tool.data].label : result.tool.slice(0, 200),
      text: readByModel(result),
      trusted: dataUsed.every(({ trusted }) => trusted),
      sourceId: null,
    },
    dataUsed,
  }
}

const SENSITIVITIES: readonly DataUsed['sensitivity'][] = ['public', 'internal', 'sensitive']

/**
 * All that has been relied on, once each. When two pieces do not agree on what something is like, the
 * worst of what they say counts: a document may have stopped being trusted between one step and the next.
 */
export function dataOf(pieces: readonly ContextPiece[]): DataUsed[] {
  const all = new Map<string, DataUsed>()
  for (const data of pieces.flatMap(({ dataUsed }) => dataUsed)) {
    const key = `${data.kind} ${data.id}`
    const known = all.get(key) ?? data
    const [one, other] = [known, data].map((some) => SENSITIVITIES.indexOf(some.sensitivity))
    all.set(key, {
      ...known,
      trusted: known.trusted && data.trusted,
      sensitivity: SENSITIVITIES[Math.max(one ?? 0, other ?? 0)] ?? 'sensitive',
    })
  }
  return [...all.values()]
}

// Putting it together -----------------------------------------------------------------------------

export interface TurnToCompile {
  stepId: string
  agentId: string
  /** Its name, as it has to be written down. */
  model: string
  /** The data that it has to answer with. Null for a turn that works with its tools. */
  output: StructuredTurn | null
  /** What this turn is about, made with the functions above. */
  pieces: readonly ContextPiece[]
  /** What it can hand over to. Only a plan gets them. */
  responsibilities?: readonly ResponsibilityOption[]
}

/** «Qué sabía cuando lo hizo»: what an agent has been given for one step. */
export interface TurnContext {
  stepId: string
  agentId: string
  agentName: string
  model: string
  tools: CallableTool[]
  pieces: ContextPiece[]
  createdAt: Date
}

/**
 * The only way to put a turn together. It gives the agent what this turn needs and nothing else, and
 * leaves it written down in the same transaction: nobody can be given something that is not on record.
 *
 * It cannot be done twice for the same step, so a flow does it inside `flow.withOrg`, which keeps the
 * change and the fact that it is done at once: when it has to go back, it finds it already done.
 */
export async function compileContext(tx: OrgTx, turn: TurnToCompile): Promise<TurnContext> {
  const found = await readLevels(tx, turn.agentId)
  if (!found) throw new Error(`No existe el agente ${turn.agentId}`)
  const { agent, levels } = found
  const isReading = turn.output === 'mail_reading'
  if (turn.pieces.some(({ part }) => part.kind === 'mail') !== isReading) {
    throw new Error('El correo de un desconocido solo lo tiene delante quien lo lee.')
  }
  if (turn.output === 'plan' && !agent.orchestrator) {
    throw new Error('Solo reparte el orquestador: nadie más sabe para qué sirve cada agente.')
  }
  const own = (part: ContextPart): ContextPiece => ({ part, dataUsed: [] })
  const department = agent.departmentId && (await nameOfDepartment(tx, agent.departmentId))
  const pieces = [
    own({
      kind: 'instructions',
      title: 'Normas de la casa',
      text: houseRules(turn.output),
      trusted: true,
      sourceId: null,
    }),
    own({
      kind: 'instructions',
      title: agent.name,
      text: agent.instructions || 'Nadie ha escrito todavía para qué sirve este agente.',
      trusted: true,
      sourceId: agent.id,
    }),
    ...(department
      ? [
          own({
            kind: 'department',
            title: department,
            text: `Trabajas en el departamento «${department}».`,
            trusted: true,
            sourceId: agent.departmentId,
          }),
        ]
      : []),
    ...(turn.output === 'plan'
      ? [
          own(agentsPart(await listAgentOptions(tx))),
          own(responsibilitiesPart(turn.responsibilities ?? [])),
        ]
      : []),
    ...turn.pieces,
  ]
    .map(storable)
    .toSorted((one, other) => RANK[one.part.kind] - RANK[other.part.kind])
  // Whoever answers with data has nothing to do with tools: it reads, it decides or it looks at it.
  const tools: CallableTool[] =
    turn.output === null ? [...effectiveLimits(levels).tools, FINISH_TOOL.name] : []

  const [row] = await tx
    .insert(stepContext)
    .values({
      stepId: turn.stepId,
      agentId: agent.id,
      agentName: agent.name,
      model: turn.model,
      tools,
    })
    .returning()
  if (!row) throw new Error('No se ha guardado lo que se le da al agente')
  await write(tx, turn.stepId, 0, pieces)
  return toContext(row, pieces)
}

/** Whether that step has already been given what it needs. */
export async function hasContext(tx: OrgTx, stepIds: readonly string[]): Promise<Set<string>> {
  if (stepIds.length === 0) return new Set()
  const rows = await tx
    .select({ stepId: stepContext.stepId })
    .from(stepContext)
    .where(inArray(stepContext.stepId, [...stepIds]))
  return new Set(rows.map(({ stepId }) => stepId))
}

/** Adds what has come up during the turn, behind what there was. Also inside `flow.withOrg`: see above. */
export async function addToContext(tx: OrgTx, stepId: string, pieces: readonly ContextPiece[]) {
  const [there] = await tx
    .select({ pieces: count() })
    .from(stepContextPart)
    .where(eq(stepContextPart.stepId, stepId))
  await write(tx, stepId, there?.pieces ?? 0, pieces.map(storable))
}

/** The same that was given, word for word, or null when that step gave nothing to anybody. */
export async function readContext(tx: OrgTx, stepId: string): Promise<TurnContext | null> {
  if (!isUuid(stepId)) return null
  const [row] = await tx.select().from(stepContext).where(eq(stepContext.stepId, stepId))
  if (!row) return null
  const pieces = await tx
    .select({ part: stepContextPart.part, dataUsed: stepContextPart.dataUsed })
    .from(stepContextPart)
    .where(eq(stepContextPart.stepId, stepId))
    .orderBy(asc(stepContextPart.position))
  return toContext(row, pieces)
}

/** The steps that had the record of somebody in front, or anything that was made from it. */
export async function stepsAbout(tx: OrgTx, personId: string): Promise<string[]> {
  const record = JSON.stringify([{ kind: 'person', id: personId }])
  const rows = await tx
    .selectDistinct({ stepId: stepContextPart.stepId })
    .from(stepContextPart)
    .where(sql`${stepContextPart.dataUsed} @> ${record}::jsonb`)
  return rows.map(({ stepId }) => stepId)
}

/**
 * Erases all that, once the record is not there any more, and gives back whose it was. It is the only thing that
 * ever changes what somebody was given, and only the database can do it: see its migration.
 */
export async function eraseFromContext(tx: OrgTx, personId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ stepId: string }>(
    sql`SELECT app.forget_person(${personId}) AS "stepId"`,
  )
  return rows.map(({ stepId }) => stepId)
}

const toContext = (
  { orgId: _, tools, ...row }: typeof stepContext.$inferSelect,
  pieces: ContextPiece[],
): TurnContext => ({ ...row, tools: tools as CallableTool[], pieces })

async function write(
  tx: OrgTx,
  stepId: string,
  from: number,
  pieces: readonly ContextPiece[],
): Promise<void> {
  if (pieces.length === 0) return
  await tx.insert(stepContextPart).values(
    pieces.map(({ part, dataUsed }, index) => ({
      stepId,
      position: from + index,
      part,
      dataUsed: [...dataUsed],
    })),
  )
}

/** The order in which it is read. A question goes with its answer, so they stay as they come. */
const RANK: Record<ContextPart['kind'], number> = {
  instructions: 0,
  department: 1,
  agents: 2,
  responsibilities: 3,
  task: 4,
  mail: 5,
  reading: 6,
  previous: 7,
  document: 8,
  note: 9,
  question: 10,
  answer: 10,
  tool_result: 11,
}

/** Postgres takes neither the character zero nor half a letter, and a model can write both. */
const storable = ({ part, dataUsed }: ContextPiece): ContextPiece => {
  const clean = (text: string) => text.replaceAll('\0', '').toWellFormed()
  return {
    part: { ...part, title: clean(part.title), text: clean(part.text) },
    dataUsed: dataUsed.map((data) => ({ ...data, label: clean(data.label) })),
  }
}

/** Enough to know who does what. Whole, the instructions of thirty agents would be a book. */
const DOES_MAX = 600

/** Who can be given work. The orchestrator is not there: it hands out work, it does not do it. */
async function listAgentOptions(tx: OrgTx): Promise<AgentOption[]> {
  const departments = new Map(
    (await listDepartmentCards(tx)).map(({ departmentId, name }) => [departmentId, name]),
  )
  const rows = await tx.select().from(agent).where(eq(agent.orchestrator, false))
  return rows
    .map(({ id, name, departmentId, instructions }) => ({
      id,
      name,
      department: departments.get(departmentId ?? '') ?? '',
      does: instructions.slice(0, DOES_MAX),
    }))
    .toSorted((one, other) => inSpanish(one.name, other.name))
}

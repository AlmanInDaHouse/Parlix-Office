import type { WorkResult } from '@office/contracts'
import { and, asc, eq, isNotNull } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import {
  answerPieces,
  type ContextPiece,
  type compileContext,
  dataOf,
  documentPiece,
  notePiece,
  previousPiece,
  readContext,
  taskPiece,
} from '../agents/index.ts'
import { actionsOf, ofTask, rejectedIn } from '../approvals/index.ts'
import { readWholeDocument } from '../knowledge/index.ts'
import { listDepartmentCards } from '../org/index.ts'
import { listDuties } from '../people/index.ts'
import { goesBefore, isWrong, partsDone, problemsIn, reviewOf } from './next.ts'
import { type HeldTask, stepsOf } from './steps.ts'
import { question, type StepRow, task, type WorkDone } from './tables.ts'
import { cut } from './words.ts'

// What each turn is given. The compiler puts it together and leaves it written down; here is what it is about.

type Turn = Pick<Parameters<typeof compileContext>[1], 'output' | 'pieces' | 'responsibilities'>

/** What a turn is about. It is looked for once, when the turn begins, and from then on it is what is on record. */
export function piecesFor(tx: OrgTx, held: HeldTask, step: StepRow): Promise<Turn> {
  switch (step.kind) {
    case 'plan':
      return forPlan(tx, held)
    case 'work':
      return forWork(tx, held, step)
    case 'review':
      return forReview(tx, held, step)
    default:
      throw new Error(`De un paso ${step.kind} no se encarga ningún modelo`)
  }
}

async function forPlan(tx: OrgTx, held: HeldTask): Promise<Turn> {
  const { id, title, request: text, trusted, dataUsed } = held.row
  const answered = await tx
    .select()
    .from(question)
    .where(and(eq(question.taskId, id), eq(question.status, 'answered')))
    .orderBy(asc(question.askedAt))
  const departments = new Map(
    (await listDepartmentCards(tx)).map(({ departmentId, name }) => [departmentId, name]),
  )
  return {
    output: 'plan',
    pieces: [
      taskPiece({ id, title, text, trusted, dataUsed }),
      ...(await leftDone(tx, held)),
      // What somebody has answered holds for the whole task, so it goes in every plan.
      ...answered.flatMap((one) =>
        answerPieces({
          questionId: one.id,
          question: one.text,
          label: one.answerLabel,
          text: one.answerText,
        }),
      ),
    ],
    responsibilities: (await listDuties(tx)).map(({ id, name, description, departmentId }) => ({
      id,
      name,
      description,
      department: departments.get(departmentId ?? '') ?? null,
    })),
  }
}

async function forWork(tx: OrgTx, held: HeldTask, step: StepRow): Promise<Turn> {
  const own = goesBefore(held.steps, step).at(-1)
  const review = own && reviewOf(held.steps, own)
  const isCorrection = review !== undefined && isWrong(review)
  const rejected = own ? await rejectedIn(tx, own.id) : []
  return {
    output: null,
    pieces: [
      // In our words: what is wrong comes apart, and it may be repeating something from outside.
      await instructionPiece(
        tx,
        held,
        step,
        [isCorrection && CORRECT_IT, rejected.length > 0 && ASK_FOR_SOMETHING_ELSE]
          .flatMap((more) => (more ? `\n\n${more}` : []))
          .join(''),
      ),
      ...(await leftDone(tx, held, own)),
      ...(own ? [await donePiece(tx, own, own.outcome as WorkDone)] : []),
      ...(await rejectedPieces(tx, own, rejected)),
      ...(isCorrection
        ? [
            await donePiece(tx, review, {
              summary: 'Lo ha revisado otro agente, y no está bien.',
              missing: problemsIn(review),
            }),
          ]
        : []),
    ],
  }
}

const CORRECT_IT = 'Ya lo has hecho una vez y al revisarlo ha salido que algo falla. Corrígelo.'
const ASK_FOR_SOMETHING_ELSE =
  'Una persona no ha aprobado algo que querías hacer fuera de la empresa, y dice por qué. Puedes proponer otra cosa una sola vez, o terminar sin ello y decirlo.'

/** What somebody has turned down of what it asked for, and why: for this turn, and for no other. */
async function rejectedPieces(
  tx: OrgTx,
  own: StepRow | undefined,
  rejected: Awaited<ReturnType<typeof rejectedIn>>,
): Promise<ContextPiece[]> {
  const pieces: ContextPiece[] = []
  for (const { id, label, args, note } of own ? rejected : []) {
    const summary = cut(JSON.stringify(args), 1500)
    const title = `Lo que propusiste: ${label}`
    pieces.push(
      await donePiece(
        tx,
        { id: own?.id ?? '', title },
        { summary, missing: ['No se ha aprobado.'] },
      ),
      notePiece({ sourceId: id, text: note }),
    )
  }
  return pieces
}

async function forReview(tx: OrgTx, held: HeldTask, step: StepRow): Promise<Turn> {
  const work = held.steps.find(({ id }) => id === step.reviewsStepId)
  if (!work) throw new Error('No está el trabajo que hay que revisar')
  const { documentIds, ...result } = work.outcome as WorkDone
  const made: ContextPiece[] = []
  for (const documentId of documentIds) {
    made.push(...(await readWholeDocument(tx, documentId)).map(documentPiece))
  }
  const seen = (await readContext(tx, work.id))?.pieces ?? []
  return {
    output: 'review',
    pieces: [
      await instructionPiece(tx, held, work),
      await donePiece(tx, work, result),
      ...made,
      // Without what the agent looked up, nobody could tell where each thing comes from.
      ...seen.filter(({ part }) => part.kind === 'tool_result'),
    ],
  }
}

/**
 * What the orchestrator tells an agent to do. It is an order of the house, wherever it comes from: that is why
 * code only takes from a plan what was on the lists. The data it was written from goes along.
 */
async function instructionPiece(tx: OrgTx, held: HeldTask, step: StepRow, more = '') {
  const plan = step.planStepId && (await readContext(tx, step.planStepId))
  return taskPiece({
    id: held.row.id,
    title: step.title,
    text: `${step.instruction ?? held.row.request}${more}`,
    trusted: true,
    dataUsed: plan ? dataOf(plan.pieces) : held.row.dataUsed,
  })
}

const donePiece = async (
  tx: OrgTx,
  step: Pick<StepRow, 'id' | 'title'>,
  { summary, missing }: WorkResult,
): Promise<ContextPiece> =>
  previousPiece({
    stepId: step.id,
    title: step.title,
    result: { summary, missing },
    pieces: (await readContext(tx, step.id))?.pieces ?? [],
  })

/** As many as its format takes. */
const MISSING_MAX = 10

/** What has been done so far, in this task and in the ones that have come out of it, except for one part. */
async function leftDone(tx: OrgTx, held: HeldTask, except?: StepRow): Promise<ContextPiece[]> {
  const pieces: ContextPiece[] = []
  const actions = await actionsOf(tx, ofTask(held.row.id))
  for (const { step, result, problems, undone } of partsDone(held.steps, actions)) {
    if (step.id === except?.id) continue
    const missing = [...undone, ...problems, ...result.missing].slice(0, MISSING_MAX)
    pieces.push(await donePiece(tx, step, { ...result, missing }))
  }
  const daughters = await tx
    .select()
    .from(task)
    .where(and(eq(task.parentTaskId, held.row.id), isNotNull(task.takenInStepId)))
    .orderBy(asc(task.createdAt))
  for (const { id, title, status, result } of daughters) {
    pieces.push(
      previousPiece({
        stepId: id,
        title,
        result: {
          summary: cut(result ?? 'No ha llegado a hacerse.', 1500),
          missing: status === 'done' ? [] : ['Esto no ha salido.'],
        },
        pieces: await allGivenIn(tx, id),
      }),
    )
  }
  return pieces
}

/** Everything that anybody had in front in a task: what comes out of it is as little to be trusted as that. */
async function allGivenIn(tx: OrgTx, taskId: string): Promise<ContextPiece[]> {
  const all: ContextPiece[] = []
  for (const { id } of await stepsOf(tx, taskId)) {
    all.push(...((await readContext(tx, id))?.pieces ?? []))
  }
  return all
}

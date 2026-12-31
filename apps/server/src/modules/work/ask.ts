import {
  can,
  type Question,
  type QuestionAnswer,
  type TaskCard,
  type TaskRequest,
} from '@office/contracts/api'
import { eq, sql } from 'drizzle-orm'
import { isUuid } from '../../db/index.ts'
import { requirePermission } from '../../http/api.ts'
import type { OrgContext } from '../../http/context.ts'
import { ApiFailure } from '../../http/failure.ts'
import { readPolicies } from '../agents/index.ts'
import { writeAudit } from '../audit/index.ts'
import { tidy } from '../knowledge/index.ts'
import { wakeTask } from './advance.ts'
import { openTask } from './open.ts'
import { departmentsOf, findTask, hasAskedForIt, optionsOf, toCard, toQuestion } from './read.ts'
import { show } from './show.ts'
import { holdTask } from './steps.ts'
import { question, type TaskRow, task } from './tables.ts'

const euros = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 6 })

/** Somebody asks the orchestrator for something. It is saved and answered at once: the work comes later. */
export function createTask(
  context: OrgContext,
  { text, budgetUsd }: TaskRequest,
): Promise<TaskCard> {
  requirePermission(context, 'tasks.request')
  return context.run(async (tx) => {
    const request = tidy(text).trim()
    if (!request) {
      const message = 'Escribe qué necesitas.'
      throw new ApiFailure('invalid', message, [{ path: ['text'], message }])
    }
    const { perTaskUsd } = (await readPolicies(tx)).organization
    if (budgetUsd !== null && budgetUsd > perTaskUsd) {
      const message = `Como mucho, ${euros.format(perTaskUsd)} $: es el tope de la empresa por tarea.`
      throw new ApiFailure('invalid', message, [{ path: ['budgetUsd'], message }])
    }
    const row = await openTask(tx, {
      request,
      trusted: true,
      dataUsed: [],
      origin: 'person',
      requestedBy: context.actor,
      budgetUsd: budgetUsd ?? perTaskUsd,
    })
    await writeAudit(tx, {
      actor: context.actor,
      action: 'task.requested',
      subject: subjectOf(row),
      data: { budgetUsd: row.budgetUsd },
    })
    return toCard(row, [])
  })
}

const subjectOf = ({ id, title }: TaskRow) => ({ type: 'task', id, label: title })

/**
 * What a person says rules over the model. Who has permission, whether somebody got there first and what can be
 * chosen are looked at with the task in our hands: until then, somebody else could be answering too.
 */
export function answerQuestion(
  context: OrgContext,
  questionId: string,
  { optionId, text }: QuestionAnswer,
): Promise<Question> {
  return context.run(async (tx) => {
    const isIt = eq(question.id, questionId)
    const [asked] = isUuid(questionId) ? await tx.select().from(question).where(isIt) : []
    if (!asked) throw noSuchQuestion()
    const row = await findTask(tx, context, asked.taskId).catch((error) => {
      throw error instanceof ApiFailure && error.code === 'not_found' ? noSuchQuestion() : error
    })
    const mayAnswer =
      can(context.session, 'tasks.request') ||
      (asked.about === 'information' && (await hasAskedForIt(tx, context, row)))
    if (!mayAnswer) throw new ApiFailure('forbidden', 'No tienes permiso para contestar a esto.')

    const held = await holdTask(tx, eq(task.id, row.id))
    const [now] = await tx.select().from(question).where(isIt)
    if (!held || now?.status !== 'pending') {
      const message =
        now?.status === 'answered'
          ? 'Ya la ha contestado alguien.'
          : 'Ya no hace falta contestarla.'
      throw new ApiFailure('conflict', message)
    }
    const option = optionId && (await optionsOf(tx, now)).find(({ id }) => id === optionId)
    if (optionId ? !option : now.about !== 'information') {
      const message = optionId ? 'Eso ya no está en la lista.' : 'Elige una de la lista.'
      throw new ApiFailure('invalid', message, [{ path: ['optionId'], message }])
    }
    const said = text && tidy(text).trim()
    if (!option && !said) {
      const message = 'Escribe una respuesta.'
      throw new ApiFailure('invalid', message, [{ path: ['text'], message }])
    }
    const label = option ? option.label : null
    const [saved] = await tx
      .update(question)
      .set({
        status: 'answered',
        answerOptionId: option ? option.id : null,
        answerLabel: label,
        answerText: said || null,
        answeredBy: context.actor,
        answeredAt: sql`clock_timestamp()`,
      })
      .where(isIt)
      .returning()
    if (!saved) throw new Error('La respuesta no se ha guardado')
    await writeAudit(tx, {
      actor: context.actor,
      action: 'question.answered',
      subject: subjectOf(held.row),
      departmentId: (await departmentsOf(tx, row.id))[0] ?? null,
      data: { about: saved.about, question: saved.text, label, text: saved.answerText },
    })
    held.hasMoved = true
    await show(tx, held)
    await wakeTask(tx, row.id)
    return toQuestion(tx, saved)
  })
}

const noSuchQuestion = () =>
  new ApiFailure('not_found', 'Esa pregunta no existe, o no puedes verla.')

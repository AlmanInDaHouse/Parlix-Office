import type { AgentOption, OrchestratorPlan, ResponsibilityOption } from '@office/contracts'
import { and, desc, eq } from 'drizzle-orm'
import type { OrgTx } from '../../db/index.ts'
import type { ContextPiece } from '../agents/index.ts'
import { listDuties } from '../people/index.ts'
import { question } from './tables.ts'
import { line, words } from './words.ts'

const DECIDED_NOTHING: Pick<OrchestratorPlan, 'steps' | 'handoffTo' | 'question' | 'closeReason'> =
  { steps: [], handoffTo: null, question: null, closeReason: null }

/**
 * What is wrong with a plan, or null. It can only name who was on the lists that it was given, word for word:
 * they are looked for in what is on record, and not in how the company is now.
 */
export function whatIsWrong(
  { steps, handoffTo }: OrchestratorPlan,
  given: readonly ContextPiece[],
): string | null {
  const isListed = (kind: 'agents' | 'responsibilities', id: string) =>
    given.some(
      ({ part }) =>
        part.kind === kind &&
        (JSON.parse(part.text) as (AgentOption | ResponsibilityOption)[]).some(
          (option) => option.id === id,
        ),
    )
  if (steps.some(({ agentId }) => !isListed('agents', agentId))) {
    return 'Dabas trabajo a un agente que no está en la lista. Copia su «id» de la lista de agentes, tal cual.'
  }
  if (handoffTo !== null && !isListed('responsibilities', handoffTo)) {
    return 'Traspasabas a una responsabilidad que no está en la lista. Copia su «id» de la lista de responsabilidades, tal cual.'
  }
  return null
}

/**
 * The plan that holds: what a person has chosen rules over what the model says, whatever it says. `proposed`
 * is null when it has not been able to make one that is worth anything.
 */
export function settlePlan(
  proposed: OrchestratorPlan | null,
  { chosen, isAny }: { chosen: string | null; isAny: boolean },
  title: string,
): OrchestratorPlan {
  const own = proposed && fitToKeep(proposed, title)
  // With nothing to choose from, whoever is asked could not answer.
  if (own?.question?.about === 'responsibility' && !isAny) {
    own.question = { ...own.question, about: 'information', suggestions: [] }
  }
  const base = { title: line(title, 120), summary: line(title, 600), ...own }
  if (chosen === null) {
    return (
      own ?? {
        ...base,
        ...DECIDED_NOTHING,
        decision: 'ask',
        question: {
          about: isAny ? 'responsibility' : 'information',
          text: `No he sabido repartir esto. ${isAny ? '¿De qué responsabilidad es?' : '¿Qué hago con ello?'}`,
          suggestions: [],
        },
      }
    )
  }
  // It may still need to know something. What it cannot do is ask again whose it is.
  if (own?.question?.about === 'information') return own
  const steps = own?.decision === 'work' ? own.steps : []
  return { ...base, ...DECIDED_NOTHING, decision: 'work', steps, handoffTo: chosen }
}

/** A model can write what nobody can see, and what Postgres does not take. */
const fitToKeep = (plan: OrchestratorPlan, title: string): OrchestratorPlan => ({
  ...plan,
  title: line(plan.title, 120, line(title, 120)),
  summary: words(plan.summary, 600) || line(title, 600),
  steps: plan.steps.map(({ agentId, ...step }) => {
    const name = line(step.title, 120)
    return { agentId, title: name, instruction: words(step.instruction, 2000) || name }
  }),
  question: plan.question && {
    about: plan.question.about,
    text: words(plan.question.text, 600) || '¿Qué hago con esto?',
    suggestions: plan.question.suggestions.map((one) => line(one, 300, '')).filter(Boolean),
  },
  closeReason: plan.closeReason && line(plan.closeReason, 300, 'No dice por qué.'),
})

/** The responsibility that somebody has said this task belongs to, while there is such a thing. */
export async function chosenDuty(tx: OrgTx, taskId: string): Promise<string | null> {
  const [last] = await tx
    .select({ id: question.answerOptionId })
    .from(question)
    .where(
      and(
        eq(question.taskId, taskId),
        eq(question.about, 'responsibility'),
        eq(question.status, 'answered'),
      ),
    )
    .orderBy(desc(question.askedAt))
    .limit(1)
  if (!last?.id) return null
  return (await listDuties(tx)).some(({ id }) => id === last.id) ? last.id : null
}

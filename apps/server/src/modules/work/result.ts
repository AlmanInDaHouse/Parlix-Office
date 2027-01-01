import type { OrchestratorPlan } from '@office/contracts'
import type { OrgTx } from '../../db/index.ts'
import type { ActionSoFar } from '../approvals/index.ts'
import { listDuties } from '../people/index.ts'
import { type PartDone, PLANS_MAX, partsDone } from './next.ts'
import type { StepRow } from './tables.ts'
import { quoted } from './words.ts'

const list = (items: readonly string[]) => items.map((item) => `- ${item}`).join('\n')

/** What a task leaves for whoever asked for it: what has been done, what is still missing and who goes on. */
export async function resultOf(
  tx: OrgTx,
  steps: readonly StepRow[],
  actions: readonly ActionSoFar[],
): Promise<string> {
  const parts = partsDone(steps, actions)
  const plan = steps.findLast(({ kind }) => kind === 'plan')?.outcome as OrchestratorPlan | null
  // Nobody has had to share anything out, and that only happens with a mail that asks for nothing.
  if (!plan) return ONLY_JUNK
  const { closeReason, handoffTo } = plan
  // The one who closes it has seen what the others were missing, and says what still is.
  const missing = closeReason ? [] : [...new Set(parts.flatMap(({ result }) => result.missing))]
  const problems = parts.flatMap(({ problems }) => problems)
  return [
    ...parts.flatMap(saidOf),
    closeReason,
    missing.length > 0 && `Falta:\n${list(missing)}`,
    problems.length > 0 && `Al revisarlo ha salido esto, y sigue sin arreglar:\n${list(problems)}`,
    handoffTo && (await whoIsNext(tx, handoffTo)),
  ]
    .filter(Boolean)
    .join('\n\n')
}

const ONLY_JUNK = 'Es publicidad: no pide nada, así que no se contesta ni se hace nada más.'

/** Until spec 303 there is no card to leave to anybody, and it is said instead of pretending. */
async function whoIsNext(tx: OrgTx, responsibilityId: string): Promise<string> {
  const duty = (await listDuties(tx)).find(({ id }) => id === responsibilityId)
  if (!duty) return 'Aquí sigue una persona, pero ya no existe la responsabilidad que lo recogía.'
  const has = quoted(duty.name)
  const [first, ...others] = duty.people.map(({ name }) => name)
  if (!first) return `Aquí sigue una persona. Nadie tiene declarada la responsabilidad ${has}.`
  const who =
    others.length > 0
      ? `una de estas personas, que tienen declarada ${has}: ${[first, ...others].join(', ')}`
      : `${first}, que tiene declarada ${has}`
  return `Aquí sigue ${who}. Parlix todavía no sabe dejarle la tarjeta: hay que avisarle a mano.`
}

/** What a part says of itself and, behind, what it asked to do and has not been done: it could not know. */
const saidOf = ({ result, undone }: PartDone) => [result.summary, ...undone]

/** Why it has not come out, for the same people. */
export function whyNot(steps: readonly StepRow[], actions: readonly ActionSoFar[]): string {
  const parts = partsDone(steps, actions).flatMap(saidOf)
  const failed = steps.findLast(
    ({ kind, mailPart }) => kind === 'plan' || (kind === 'work' && mailPart === null),
  )
  const why =
    failed?.status === 'failed'
      ? `No ha salido ${quoted(failed.title)}: ${failed.summary}`
      : `No ha salido: el orquestador la ha planificado ${PLANS_MAX} veces y no ha llegado a nada.`
  return [...parts, why].join('\n\n')
}

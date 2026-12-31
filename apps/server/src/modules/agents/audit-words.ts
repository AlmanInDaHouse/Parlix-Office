import { type Autonomy, TOOLS, type ToolName } from '@office/contracts'
import type { AgentInput, AuditEntry, PolicyLevel } from '@office/contracts/api'
import type { OrgTx } from '../../db/index.ts'
import { type AuditRecord, enumerated, fromTo, quoted } from '../audit/index.ts'
import type { changesBetween } from './changes.ts'
import { nameOfDepartment } from './departments.ts'
import { dollars } from './money.ts'

/** What can be decided about an agent or about a level of limits. */
type Decided = Partial<Omit<AgentInput, 'departmentId'>> &
  Partial<PolicyLevel> & { departmentId?: string | null }
type Details = AuditEntry['details']

const AUTONOMY: Record<Autonomy, string> = {
  blocked: 'bloqueado',
  supervised: 'supervisado',
  semiautonomous: 'semiautónomo',
  autonomous: 'autónomo',
}
/** Nothing of its own: what is said further up applies. */
const NOT_SET = 'sin fijar'
const named = (tools: readonly ToolName[]) =>
  enumerated(
    tools.map((tool) => quoted(TOOLS[tool].label)),
    'ninguna',
  )
const lost = (before: readonly ToolName[], after: readonly ToolName[]) =>
  before.filter((tool) => !after.includes(tool))

/** How the log says each thing that has been decided, in the order in which the screen asks for them. */
async function inWords(tx: OrgTx, decided: Decided): Promise<Map<keyof Decided, string>> {
  const { name, departmentId, autonomy, ceiling, perTaskUsd, perDayUsd } = decided
  const words = new Map<keyof Decided, string>()
  if (name !== undefined) words.set('name', quoted(name))
  if (departmentId) words.set('departmentId', (await nameOfDepartment(tx, departmentId)) ?? 'otro')
  if (autonomy !== undefined) words.set('autonomy', autonomy ? AUTONOMY[autonomy] : NOT_SET)
  if (ceiling !== undefined) words.set('ceiling', ceiling ? AUTONOMY[ceiling] : NOT_SET)
  if (perTaskUsd !== undefined) {
    words.set('perTaskUsd', perTaskUsd === null ? NOT_SET : dollars(perTaskUsd))
  }
  if (perDayUsd !== undefined) {
    words.set('perDayUsd', perDayUsd === null ? NOT_SET : dollars(perDayUsd))
  }
  return words
}
const LABELS: Partial<Record<keyof Decided, string>> = {
  name: 'Nombre',
  departmentId: 'Departamento',
  autonomy: 'Autonomía',
  ceiling: 'Techo de autonomía',
  perTaskUsd: 'Gasto por tarea',
  perDayUsd: 'Gasto al día',
}

/** What an agent was like when it was created or deleted. */
export async function agentInWords(tx: OrgTx, decided: Decided): Promise<Details> {
  const words = await inWords(tx, decided)
  words.delete('name')
  return [
    ...[...words].map(([key, value]) => ({ label: LABELS[key] ?? '', value })),
    { label: 'Herramientas', value: named(decided.tools ?? []) },
  ]
}

/** What has changed of an agent or of a level of limits. Of the instructions, only that they have. */
export async function changesInWords(
  tx: OrgTx,
  changes: NonNullable<ReturnType<typeof changesBetween>>,
): Promise<Details> {
  const { before, after } = changes as { before: Decided; after: Decided }
  const was = await inWords(tx, before)
  const details = [...(await inWords(tx, after))].map(([key, value]) => ({
    label: LABELS[key] ?? '',
    value: fromTo(was.get(key) ?? 'ninguno', value),
  }))
  if (after.color !== undefined) details.push({ label: 'Color', value: 'otro' })
  if (after.instructions !== undefined) details.push({ label: 'Instrucciones', value: 'otras' })
  for (const [label, key] of [
    ['Herramientas', 'tools'],
    ['Herramientas prohibidas', 'forbiddenTools'],
  ] as const) {
    const [old = [], now = []] = [before[key], after[key]]
    const [added, removed] = [lost(now, old), lost(old, now)]
    if (added.length > 0) details.push({ label: `${label} que se añaden`, value: named(added) })
    if (removed.length > 0) details.push({ label: `${label} que se quitan`, value: named(removed) })
  }
  return details
}

/** Who is stopped or starts again: «ha parado a los agentes de Ventas». */
export function agentsIn({ type, label }: AuditRecord['subject']) {
  if (type === 'organization') return 'a todos los agentes'
  return type === 'department' ? `a los agentes de ${label}` : `al agente ${quoted(label)}`
}
/** Why it was stopped or, when it starts again, who had stopped it. */
export function haltInWords(reason: string | null, stoppedBy: readonly string[]): Details {
  const details = reason ? [{ label: 'Motivo', value: reason }] : []
  const who = [...new Set(stoppedBy)]
  if (who.length > 0) details.push({ label: 'Lo había parado', value: enumerated(who, '') })
  return details
}

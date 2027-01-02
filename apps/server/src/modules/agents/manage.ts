import type { EventActor, ToolName } from '@office/contracts'
import {
  type Agent,
  type AgentChange,
  AgentInput,
  type OrchestratorChange,
  type OrchestratorInput,
  type Session,
} from '@office/contracts/api'
import { eq, sql } from 'drizzle-orm'
import { isUuid, type OrgTx } from '../../db/index.ts'
import { requirePermission } from '../../http/api.ts'
import type { OrgContext } from '../../http/context.ts'
import { ApiFailure } from '../../http/failure.ts'
import { enumerated, quoted, writeAudit } from '../audit/index.ts'
import { tidy, tidyLine } from '../knowledge/index.ts'
import { listPersonCards } from '../people/index.ts'
import { noSuchAgent, readAgent } from './agents.ts'
import { agentInWords, changesInWords } from './audit-words.ts'
import { changesBetween } from './changes.ts'
import { nameOfDepartment } from './departments.ts'
import { invalid, refused } from './failures.ts'
import { isHalted, leaveNoHaltBehind, lockHalts, showHalts } from './halts.ts'
import { above, beyond, inOrder, toolsOf } from './limits.ts'
import { personCalled } from './names.ts'
import { type AgentRow, grantsOf, readPolicies } from './policy.ts'
import { agent, agentGrant, agentState } from './tables.ts'

/** What belongs to modules that already use this one. `http/server.ts` brings it. */
export interface AgentDependencies {
  /** What everybody with an account here is called. Not all of them have a record. */
  accountNames(context: OrgContext): Promise<string[]>
  /** Takes an agent off the plan, in the same transaction that deletes it. */
  leavePlan(tx: OrgTx, agent: { id: string; name: string }, actor: EventActor): Promise<unknown>
  /** What an agent has in its hands or in its queue: what it is called, if they can read it, and how much more. */
  workOfAgent(tx: OrgTx, session: Session, agentId: string): Promise<WorkLeft>
  /**
   * Makes these agents go on with what they had. It is called last, in the transaction that changes who is stopped or
   * who there is, also when nobody goes on because of it: what was going to leave may not leave any more.
   */
  resumeWork(tx: OrgTx, agentIds: readonly string[]): Promise<void>
}

interface WorkLeft {
  titles: readonly string[]
  /** The ones that whoever asks cannot read. They only get to know how many they are. */
  others: number
}

/** What is decided about an agent. The rest of its row is not up to anybody. */
type Fields = Omit<AgentInput, 'departmentId'> & { departmentId: string | null }

export async function createAgent(
  context: OrgContext,
  input: AgentInput,
  { accountNames }: AgentDependencies,
): Promise<Agent> {
  requirePermission(context, 'agents.edit', input.departmentId)
  const staff = await accountNames(context)
  return context.run(async (tx) => {
    const fields = tidied(input)
    await check(tx, fields, null, staff)
    // Without it, a stop of its department that is being written down right now would not reach it.
    await lockHalts(tx)
    const { tools, ...values } = fields
    const [row] = await tx.insert(agent).values(values).returning()
    if (!row) throw new Error('El agente no se ha guardado')
    await giveTools(tx, row.id, tools)
    await tx.insert(agentState).values({ agentId: row.id, halted: await isHalted(tx, row.id) })
    await writeAudit(tx, {
      topic: 'agents',
      actor: context.actor,
      action: 'agent.created',
      text: `ha creado el agente ${quoted(row.name)}`,
      details: await agentInWords(tx, fields),
      subject: subjectOf(row),
      departmentId: row.departmentId,
      data: fields,
    })
    return readAgent(tx, row.id)
  })
}

/** It applies from its next step: whatever it is doing goes on with what it was given. */
export async function updateAgent(
  context: OrgContext,
  agentId: string,
  { basedOn, ...input }: AgentChange,
  { accountNames, resumeWork }: AgentDependencies,
): Promise<Agent> {
  const staff = await accountNames(context)
  return context.run(async (tx) => {
    const row = await findToChange(tx, context, agentId)
    if (row.orchestrator) {
      throw new ApiFailure(
        'conflict',
        'El orquestador se cambia aparte: no tiene departamento, y sus herramientas no se eligen.',
      )
    }
    requirePermission(context, 'agents.edit', input.departmentId)
    return save(tx, context, row, { basedOn, input, staff, resumeWork })
  })
}

export async function updateOrchestrator(
  context: OrgContext,
  { basedOn, ...input }: OrchestratorChange,
  { accountNames, resumeWork }: AgentDependencies,
): Promise<Agent> {
  requirePermission(context, 'agents.edit')
  const staff = await accountNames(context)
  return context.run(async (tx) => {
    const [row] = await tx
      .select()
      .from(agent)
      .where(eq(agent.orchestrator, true))
      .for('no key update')
    if (!row) throw new Error('La empresa no tiene orquestador')
    return save(tx, context, row, { basedOn, input, staff, resumeWork })
  })
}

/** As many as somebody can read at once. */
const TITLES_MAX = 3

function leftInWords({ titles, others }: WorkLeft): string {
  if (titles.length === 0 && others > 0) {
    return `${others === 1 ? 'una tarea' : `${others} tareas`} a medias, que no puedes ver`
  }
  const shown = titles.slice(0, TITLES_MAX).map(quoted)
  const rest = titles.length - shown.length + others
  if (rest > 0) shown.push(rest === 1 ? 'otra tarea' : `otras ${rest} tareas`)
  return `trabajo a medias${shown.length > 0 ? `: ${enumerated(shown, '')}` : ''}`
}

/** What it has spent stays, and so does «qué sabía cuando lo hizo». */
export function deleteAgent(
  context: OrgContext,
  agentId: string,
  { leavePlan, workOfAgent, resumeWork }: AgentDependencies,
): Promise<void> {
  return context.run(async (tx) => {
    const row = await findToChange(tx, context, agentId, 'update')
    if (row.orchestrator) {
      throw new ApiFailure('conflict', 'El orquestador no se borra: es quien reparte el trabajo.')
    }
    // Before its state, which is the order of whoever stops somebody.
    await lockHalts(tx)
    await leaveNoHaltBehind(tx, context, row, 'delete')
    // Locked, so that nobody gives it work between looking and deleting it.
    const [now] = await tx
      .select({ state: agentState.state })
      .from(agentState)
      .where(eq(agentState.agentId, row.id))
      .for('update')
    const work = await workOfAgent(tx, context.session, row.id)
    const isBusy = now && now.state !== 'idle' && now.state !== 'done'
    if (isBusy || work.titles.length + work.others > 0) {
      throw new ApiFailure(
        'conflict',
        `«${row.name}» tiene ${leftInWords(work)}. Bórralo cuando termine, o cancela antes lo que tiene.`,
      )
    }
    const fields = fieldsOf(row, await grantsOf(tx, row.id))
    await leavePlan(tx, row, context.actor)
    await tx.delete(agent).where(eq(agent.id, row.id))
    await writeAudit(tx, {
      topic: 'agents',
      actor: context.actor,
      action: 'agent.deleted',
      text: `ha borrado el agente ${quoted(row.name)}`,
      details: await agentInWords(tx, fields),
      subject: subjectOf(row),
      departmentId: row.departmentId,
      data: fields,
    })
    await resumeWork(tx, [])
  })
}

async function save(
  tx: OrgTx,
  context: OrgContext,
  row: AgentRow,
  change: {
    basedOn: string
    input: AgentInput | OrchestratorInput
    staff: readonly string[]
    resumeWork: AgentDependencies['resumeWork']
  },
): Promise<Agent> {
  const before = fieldsOf(row, await grantsOf(tx, row.id))
  const after = tidied({ ...before, ...change.input })
  const changes = changesBetween(before, after)
  // In milliseconds, which is all that the date they were given keeps.
  if (changes && row.updatedAt.getTime() !== Date.parse(change.basedOn)) {
    throw new ApiFailure(
      'conflict',
      `Alguien ha cambiado a «${row.name}» mientras lo tenías abierto. Ábrelo otra vez para no deshacer lo suyo.`,
    )
  }
  await check(tx, after, before, change.staff)
  if (!changes) return readAgent(tx, row.id)
  const isMoving = after.departmentId !== before.departmentId
  if (isMoving) {
    await lockHalts(tx)
    await leaveNoHaltBehind(tx, context, row, 'move')
  }
  const { tools, ...values } = after
  await tx
    .update(agent)
    .set({ ...values, updatedAt: sql`now()` })
    .where(eq(agent.id, row.id))
  if (!row.orchestrator) await giveTools(tx, row.id, tools)
  // Where it goes there may be a stop, and where it was there may have been one.
  if (isMoving) await change.resumeWork(tx, await showHalts(tx, context.actor))
  await writeAudit(tx, {
    topic: 'agents',
    actor: context.actor,
    action: 'agent.updated',
    text: `ha cambiado el agente ${quoted(after.name)}`,
    details: await changesInWords(tx, changes),
    subject: { ...subjectOf(row), label: after.name },
    departmentId: after.departmentId,
    data: changes,
  })
  return readAgent(tx, row.id)
}

/** Looked at again once it is clean, which can make it longer: some letters are written with two. */
const Written = AgentInput.pick({ name: true, instructions: true })

/** What somebody wants for an agent, or the failure that says what cannot be. */
async function check(
  tx: OrgTx,
  fields: Fields,
  before: Fields | null,
  staff: readonly string[],
): Promise<void> {
  const { name, departmentId, instructions } = fields
  if (!name) throw invalid('name', 'Escribe un nombre.')
  const { error } = Written.safeParse({ name, instructions })
  if (error) {
    throw refused(error.issues.map(({ path, message }) => ({ path: path.map(String), message })))
  }
  if (departmentId !== null && (await nameOfDepartment(tx, departmentId)) === null) {
    throw invalid('departmentId', 'Ese departamento no existe.')
  }
  // Also when it was already called like that: whoever has the name may have come later.
  const people = await listPersonCards(tx)
  const who = personCalled(name, [...staff, ...people.map((person) => person.name)])
  if (who) {
    throw invalid(
      'name',
      `«${who}» trabaja aquí, y un agente no puede llamarse como una persona. Ponle un nombre que diga lo que hace.`,
    )
  }
  const { organization, departments } = await readPolicies(tx)
  const levels = above(organization, departments.get(departmentId ?? ''))
  const issues = beyond(fields, before, levels)
  if (issues.length > 0) throw refused(issues)
}

/**
 * Nothing that cannot be seen stays, neither in the name nor in the instructions: whoever pastes them
 * from somewhere may be bringing orders between two letters that nobody else is going to read.
 */
const tidied = <T extends Fields>(fields: T): T => ({
  ...fields,
  name: tidyLine(fields.name),
  instructions: tidy(fields.instructions).trim(),
  tools: inOrder(fields.tools),
})

const fieldsOf = (row: AgentRow, granted: readonly ToolName[]): Fields => ({
  name: row.name,
  departmentId: row.departmentId,
  color: row.color,
  instructions: row.instructions,
  tools: inOrder(toolsOf(row, granted)),
  autonomy: row.autonomy,
  perTaskUsd: row.perTaskUsd,
  perDayUsd: row.perDayUsd,
})

const subjectOf = ({ id, name }: AgentRow) => ({ type: 'agent', id, label: name })

async function giveTools(tx: OrgTx, agentId: string, tools: readonly ToolName[]) {
  await tx.delete(agentGrant).where(eq(agentGrant.agentId, agentId))
  if (tools.length === 0) return
  await tx.insert(agentGrant).values(tools.map((tool) => ({ agentId, tool })))
}

/**
 * Until the end, so that two people do not change it at once. Unless it is going to be deleted, a stop
 * can still be put on it meanwhile: that only needs it not to go away, and must not wait for anybody.
 */
async function findToChange(
  tx: OrgTx,
  context: OrgContext,
  agentId: string,
  lock: 'update' | 'no key update' = 'no key update',
) {
  const [row] = isUuid(agentId)
    ? await tx.select().from(agent).where(eq(agent.id, agentId)).for(lock)
    : []
  if (!row) throw noSuchAgent()
  requirePermission(context, 'agents.edit', row.departmentId)
  return row
}

import { isDeepStrictEqual } from 'node:util'
import type { EventActor } from '@office/contracts'
import {
  type Department,
  type DepartmentCard,
  DepartmentInput,
  type Member,
} from '@office/contracts/api'
import { eq, sql } from 'drizzle-orm'
import type { Accounts } from '../../db/accounts.ts'
import { isUuid, type OrgTx, stillUsedBy } from '../../db/index.ts'
import { check, requirePermission } from '../../http/api.ts'
import type { OrgContext } from '../../http/context.ts'
import { ApiFailure } from '../../http/failure.ts'
import { quoted, writeAudit } from '../audit/index.ts'
import { changingPeople, listDuties, listPersonCards, orNull, tidied } from '../people/index.ts'
import { listMembers } from './members.ts'
import { department, departmentManager } from './tables.ts'
import { departmentChangesInWords, whatIsLeft } from './words.ts'

/** What belongs to modules that already use this one. `http/server.ts` brings it. */
export interface DepartmentDependencies {
  accounts: Accounts
  agents(tx: OrgTx): Promise<{ name: string; departmentId: string | null }[]>
  /** Leaves its rooms without an owner, in the same transaction that deletes it. */
  releaseRooms(
    tx: OrgTx,
    department: { id: string; name: string },
    actor: EventActor,
  ): Promise<unknown>
}

type DepartmentRow = typeof department.$inferSelect

const READ = { isolationLevel: 'repeatable read', readOnly: true } as const
const inSpanish = sql`${department.name} COLLATE "es-x-icu"`

export async function listDepartmentCards(tx: OrgTx): Promise<DepartmentCard[]> {
  return tx
    .select({ departmentId: department.id, name: department.name, color: department.color })
    .from(department)
    .orderBy(inSpanish)
}

export async function listDepartments(
  context: OrgContext,
  dependencies: DepartmentDependencies,
): Promise<Department[]> {
  const members = await listMembers(dependencies.accounts, context)
  return context.run(async (tx) => {
    const rows = await tx.select().from(department).orderBy(inSpanish)
    return withEverybody(tx, rows, members, dependencies)
  }, READ)
}

export async function createDepartment(
  context: OrgContext,
  input: DepartmentInput,
): Promise<Department> {
  requirePermission(context, 'departments.edit')
  return changingPeople(context, async (tx, now) => {
    requirePermission(now, 'departments.edit')
    const fields = cleaned(input)
    await refuseTakenName(tx, fields.name)
    const [row] = await tx.insert(department).values(fields).returning()
    if (!row) throw new Error('El departamento no se ha guardado')
    await writeAudit(tx, {
      topic: 'people',
      actor: context.actor,
      action: 'department.created',
      text: `ha creado el departamento ${quoted(row.name)}`,
      details: [],
      subject: subjectOf(row),
      departmentId: row.id,
      data: fields,
    })
    return { ...toDepartment(row), managers: [], peopleCount: 0, agentCount: 0 }
  })
}

export async function updateDepartment(
  context: OrgContext,
  departmentId: string,
  input: DepartmentInput,
  dependencies: DepartmentDependencies,
): Promise<Department> {
  const members = await listMembers(dependencies.accounts, context)
  return changingPeople(context, async (tx, now) => {
    const before = await findDepartment(tx, departmentId)
    requirePermission(now, 'departments.edit', before.id)
    const fields = cleaned(input)
    await refuseTakenName(tx, fields.name, before.id)
    const { name, color, description } = before
    if (!isDeepStrictEqual(fields, { name, color, description })) {
      await tx.update(department).set(fields).where(eq(department.id, before.id))
      await writeAudit(tx, {
        topic: 'people',
        actor: context.actor,
        action: 'department.updated',
        text: `ha cambiado el departamento ${quoted(fields.name)}`,
        details: departmentChangesInWords(before, fields),
        subject: subjectOf({ ...before, ...fields }),
        departmentId: before.id,
        data: { before: { name, color, description }, after: fields },
      })
    }
    const [updated] = await withEverybody(tx, [{ ...before, ...fields }], members, dependencies)
    if (!updated) throw new Error('El departamento no se ha guardado')
    return updated
  })
}

/** Only an empty one. Who ran it, its limits and its stops go with it, and its rooms are of nobody. */
export async function deleteDepartment(
  context: OrgContext,
  departmentId: string,
  { agents, releaseRooms }: DepartmentDependencies,
): Promise<void> {
  requirePermission(context, 'departments.edit')
  await changingPeople(context, async (tx, now) => {
    requirePermission(now, 'departments.edit')
    const row = await findDepartment(tx, departmentId)
    const isIn = (one: { departmentId: string | null }) => one.departmentId === row.id
    const left = whatIsLeft({
      people: (await listPersonCards(tx)).filter(isIn),
      agents: (await agents(tx)).filter(isIn),
      duties: (await listDuties(tx)).filter(isIn),
    })
    if (left) {
      throw new ApiFailure(
        'conflict',
        `${quoted(row.name)} no se puede borrar mientras le quede algo. ${left} Cámbialos antes de departamento, o bórralos.`,
      )
    }
    await releaseRooms(tx, row, context.actor)
    try {
      await tx.delete(department).where(eq(department.id, row.id))
    } catch (error) {
      throw refusedByWhatIsLeft(error, row.name)
    }
    await writeAudit(tx, {
      topic: 'people',
      actor: context.actor,
      action: 'department.deleted',
      text: `ha borrado el departamento ${quoted(row.name)}`,
      details: [],
      subject: subjectOf(row),
      departmentId: row.id,
    })
  })
}

/** What this module cannot see, or what has arrived since it looked: the keys of the database know. */
function refusedByWhatIsLeft(error: unknown, name: string): unknown {
  const table = stillUsedBy(error)
  if (!table) return error
  return new ApiFailure(
    'conflict',
    table === 'document'
      ? `${quoted(name)} no se puede borrar mientras tenga documentos. Pásalos antes a otro departamento, o bórralos.`
      : `${quoted(name)} no se puede borrar: alguien le acaba de añadir algo. Míralo y vuelve a intentarlo.`,
  )
}

/** Who runs each one, in the order of `members`, and how many there are inside. */
async function withEverybody(
  tx: OrgTx,
  rows: DepartmentRow[],
  members: Member[],
  { agents }: DepartmentDependencies,
): Promise<Department[]> {
  const runs = await tx.select().from(departmentManager)
  const people = Map.groupBy(await listPersonCards(tx), ({ departmentId }) => departmentId)
  const inside = Map.groupBy(await agents(tx), ({ departmentId }) => departmentId)
  return rows.map((row) => {
    const isRunBy = (userId: string) =>
      runs.some((run) => run.departmentId === row.id && run.userId === userId)
    return {
      ...toDepartment(row),
      managers: members
        .filter(({ userId }) => isRunBy(userId))
        .map(({ userId, name }) => ({ userId, name })),
      peopleCount: people.get(row.id)?.length ?? 0,
      agentCount: inside.get(row.id)?.length ?? 0,
    }
  })
}

async function findDepartment(tx: OrgTx, departmentId: string): Promise<DepartmentRow> {
  const [row] = isUuid(departmentId)
    ? await tx.select().from(department).where(eq(department.id, departmentId))
    : []
  if (!row) throw new ApiFailure('not_found', 'Ese departamento no existe.')
  return row
}

async function refuseTakenName(tx: OrgTx, name: string, except?: string) {
  const [taken] = await tx
    .select({ id: department.id, name: department.name })
    .from(department)
    .where(sql`lower(${department.name}) = lower(${name})`)
  if (!taken || taken.id === except) return
  throw new ApiFailure(
    'conflict',
    `Ya hay un departamento que se llama ${quoted(taken.name)}. Ponle otro nombre.`,
  )
}

const cleaned = ({ name, color, description }: DepartmentInput): DepartmentInput =>
  check(DepartmentInput, { name: tidied(name), color, description: orNull(description) })

const toDepartment = ({ id, name, color, description }: DepartmentRow) => ({
  id,
  name,
  color,
  description,
})
const subjectOf = ({ id, name }: DepartmentRow) => ({ type: 'department', id, label: name })

import type { EventActor } from '@office/contracts'
import { can, type DepartmentCard, type Member, type Person } from '@office/contracts/api'
import { eq, type SQL, sql } from 'drizzle-orm'
import { isUuid, type OrgTx } from '../../db/index.ts'
import type { OrgContext } from '../../http/context.ts'
import { ApiFailure } from '../../http/failure.ts'
import { person, personResponsibility, responsibility } from './tables.ts'

/** What belongs to modules that already use this one. `http/server.ts` brings it. */
export interface PeopleDependencies {
  departments(tx: OrgTx): Promise<DepartmentCard[]>
  /** Everybody with an account here. */
  accounts(context: OrgContext): Promise<Account[]>
  /** Where the desk of each person is in the plan of today, by their record. */
  seats(tx: OrgTx): Promise<ReadonlyMap<string, NonNullable<Person['seat']>>>
  /** Takes somebody off the plan, in the same transaction that deletes their record. */
  leavePlan(tx: OrgTx, person: { id: string; label: string }, actor: EventActor): Promise<unknown>
  /** Erases what agents had looked up of somebody, in the same transaction and once their record is gone. */
  forgetPerson(tx: OrgTx, personId: string): Promise<void>
}
export type Account = Pick<Member, 'userId' | 'email' | 'role'>

export type PersonRow = typeof person.$inferSelect

/**
 * When a record changes. At least one thousandth of a second later than the last time, which is what the
 * API can tell apart: if not, whoever had it open would not find out that it has changed.
 */
export const LATER = sql`greatest(clock_timestamp(), ${person.updatedAt} + interval '1 millisecond')`

/** The records that `which` says, by name, with the responsibilities of each one, also by name. */
export async function readRows(
  tx: OrgTx,
  which?: SQL,
): Promise<(PersonRow & { duties: { id: string; name: string }[] })[]> {
  const rows = await tx
    .select()
    .from(person)
    .where(which)
    .orderBy(sql`${person.name} COLLATE "es-x-icu"`, person.id)
  const held = await tx
    .select({
      personId: personResponsibility.personId,
      id: responsibility.id,
      name: responsibility.name,
    })
    .from(personResponsibility)
    .innerJoin(responsibility, eq(responsibility.id, personResponsibility.responsibilityId))
    .innerJoin(person, eq(person.id, personResponsibility.personId))
    .where(which)
    .orderBy(sql`${responsibility.name} COLLATE "es-x-icu"`)
  const byPerson = Map.groupBy(held, ({ personId }) => personId)
  return rows.map((row) => ({
    ...row,
    duties: (byPerson.get(row.id) ?? []).map(({ id, name }) => ({ id, name })),
  }))
}

/** Whoever looks at the records, with the accounts that they may get to see. */
export interface Viewer {
  session: OrgContext['session']
  accounts: readonly Account[]
}

/** The accounts are only asked for when whoever looks can see any besides their own. */
export async function viewerOf(
  context: OrgContext,
  { accounts }: Pick<PeopleDependencies, 'accounts'>,
): Promise<Viewer> {
  const { session } = context
  const seesSome = session.grants.some(({ permission }) =>
    ['members.manage', 'people.edit'].includes(permission),
  )
  return { session, accounts: seesSome ? await accounts(context) : [] }
}

export async function readPeople(
  tx: OrgTx,
  viewer: Viewer,
  { seats }: Pick<PeopleDependencies, 'seats'>,
  which?: SQL,
): Promise<Person[]> {
  const rows = await readRows(tx, which)
  const places = await seats(tx)
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    jobTitle: row.jobTitle,
    departmentId: row.departmentId,
    responsibilityIds: row.duties.map(({ id }) => id),
    schedule: row.schedule,
    channel: row.channel,
    avatar: row.avatar,
    hasAccount: row.userId !== null,
    account: accountOf(row, viewer),
    seat: places.get(row.id) ?? null,
    updatedAt: row.updatedAt.toISOString(),
  }))
}

export async function readPerson(
  tx: OrgTx,
  viewer: Viewer,
  dependencies: Pick<PeopleDependencies, 'seats'>,
  personId: string,
): Promise<Person> {
  const [found] = isUuid(personId)
    ? await readPeople(tx, viewer, dependencies, eq(person.id, personId))
    : []
  if (!found) throw noSuchRecord()
  return found
}

export const noSuchRecord = () => new ApiFailure('not_found', 'Esa ficha no existe.')

/** With which mail somebody signs in is for them, for who manages the accounts and for who can change this. */
function accountOf(
  { userId, departmentId }: PersonRow,
  { session, accounts }: Viewer,
): Person['account'] {
  if (!userId) return null
  const { user, role } = session
  if (userId === user.id) return role && { userId, email: user.email, role }
  if (!can(session, 'members.manage') && !can(session, 'people.edit', departmentId)) return null
  const found = accounts.find((account) => account.userId === userId)
  return found ? { userId, email: found.email, role: found.role } : null
}

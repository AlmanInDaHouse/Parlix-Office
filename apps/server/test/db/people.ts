import { DEFAULT_AVATAR } from '@office/contracts'
import type { MyPersonInput, Person, PersonInput } from '@office/contracts/api'
import { eq } from 'drizzle-orm'
import { auditLog } from '../../src/modules/audit/tables.ts'
import type { TestCompany } from './app.ts'
import type { TestDatabase } from './harness.ts'

export type Browser = TestCompany['owner']['browser']

/** What whoever fills in a record sends. */
export const personFields = (name: string, rest: Partial<PersonInput> = {}): PersonInput => ({
  name,
  jobTitle: null,
  departmentId: null,
  responsibilityIds: [],
  schedule: null,
  channel: null,
  avatar: DEFAULT_AVATAR,
  ...rest,
})

export const createPerson = (browser: Browser, name: string, rest: Partial<PersonInput> = {}) =>
  browser.call('createPerson', { body: personFields(name, rest) })

export const getPerson = async (browser: Browser, personId: string) =>
  (await browser.call('getPerson', { params: { personId } })).data

/** The same record with something else in it, as whoever had it open would save it. */
const onTopOf = (
  { name, jobTitle, departmentId, responsibilityIds, schedule, channel, avatar, updatedAt }: Person,
  changes: Partial<PersonInput & { basedOn: string }>,
) => ({
  name,
  jobTitle,
  departmentId,
  responsibilityIds,
  schedule,
  channel,
  avatar,
  basedOn: updatedAt,
  ...changes,
})

export const updatePerson = (
  browser: Browser,
  before: Person,
  changes: Partial<PersonInput & { basedOn: string }>,
) =>
  browser.call('updatePerson', { params: { personId: before.id }, body: onTopOf(before, changes) })

export function updateMine(browser: Browser, before: Person, changes: Partial<MyPersonInput>) {
  const { departmentId: _, ...body } = onTopOf(before, changes)
  return browser.call('updateMyRecord', { body })
}

export const createDuty = async (
  browser: Browser,
  name: string,
  departmentId: string | null = null,
) =>
  (await browser.call('createResponsibility', { body: { name, description: null, departmentId } }))
    .data.id

/** What has been written in the log about people, from the first to the last. */
export const peopleLog = (test: TestDatabase, orgId: string) =>
  test.database.withOrg(orgId, (tx) =>
    tx.select().from(auditLog).where(eq(auditLog.topic, 'people')).orderBy(auditLog.at),
  )

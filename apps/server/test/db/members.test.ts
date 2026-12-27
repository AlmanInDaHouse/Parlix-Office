import { randomUUID } from 'node:crypto'
import { type EndpointName, Member } from '@office/contracts/api'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { invitation, member } from '../../src/accounts/tables.ts'
import { auditLog } from '../../src/modules/audit/tables.ts'
import { removeMember, updateMember } from '../../src/modules/org/members.ts'
import { departmentManager } from '../../src/modules/org/tables.ts'
import { person } from '../../src/modules/people/tables.ts'
import { createRecord, openTestApp, type TestApp } from './app.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'

let test: TestDatabase
let app: TestApp
beforeAll(async () => {
  test = await createTestDatabase()
  app = await openTestApp(test)
})
afterAll(async () => {
  await app?.close()
  await test?.destroy()
})

const employee = { role: 'employee' as const, managedDepartmentIds: [], personId: null }
const roleOf = async (orgId: string, userId: string) => {
  const [row] = await test.accounts.db
    .select({ role: member.role })
    .from(member)
    .where(and(eq(member.organizationId, orgId), eq(member.userId, userId)))
  return row?.role ?? null
}
const auditOf = (orgId: string) =>
  test.database.withOrg(orgId, (tx) => tx.select().from(auditLog).orderBy(auditLog.at))

describe('the accounts of a company', () => {
  it('are listed with their role, their departments and their record, and only its own', async () => {
    const { orgId, owner, sales, join } = await app.company()
    await (await app.company('Otra')).join('employee', { name: 'Extraño' })
    const nuria = await join('manager', { name: 'Nuria', manages: [sales], worksIn: sales })
    await join('auditor', { name: 'Zoe' })

    const { data } = await owner.browser.call('listMembers')
    const members = data.members.map((row) => Member.parse(row))
    expect(members.map(({ name, role }) => [name, role])).toEqual([
      ['Nuria', 'manager'],
      ['Olga Dueña', 'owner'],
      ['Zoe', 'auditor'],
    ])
    expect(members[0]).toMatchObject({
      userId: nuria.userId,
      email: nuria.email,
      personId: nuria.personId,
      managedDepartmentIds: [sales],
    })
    expect(await roleOf(orgId, nuria.userId)).toBe('manager')
  })

  it('are only for whoever manages them', async () => {
    const { orgId, owner, sales, join } = await app.company()
    const target = await join('employee')
    const calls: [EndpointName, object][] = [
      ['listMembers', {}],
      ['updateMember', { params: { userId: target.userId }, body: employee }],
      ['removeMember', { params: { userId: target.userId } }],
      ['listInvitations', {}],
      ['createInvitation', { body: { ...employee, email: 'x@prueba.example' } }],
      ['cancelInvitation', { params: { invitationId: randomUUID() } }],
    ]
    for (const role of ['manager', 'employee', 'auditor'] as const) {
      const { browser } = await join(role, role === 'manager' ? { manages: [sales] } : {})
      for (const [name, input] of calls) {
        expect((await browser.call(name, input)).status, `${role} · ${name}`).toBe(403)
      }
    }
    expect(await roleOf(orgId, target.userId)).toBe('employee')
    const { browser } = await join('admin')
    expect((await browser.call('listMembers')).status).toBe(200)
    expect((await owner.browser.call('listMembers')).data.members).toHaveLength(6)
  })
})

describe('changing an account', () => {
  it('gives and takes departments and record, and it counts from the next request', async () => {
    const { orgId, owner, sales, support, join } = await app.company()
    const laura = await join('employee', { name: 'Laura' })
    const personId = await createRecord(test, orgId, 'Laura')
    const params = { userId: laura.userId }

    const promoted = await owner.browser.call('updateMember', {
      params,
      body: { role: 'manager', managedDepartmentIds: [sales, sales], personId },
    })
    expect(promoted.status).toBe(200)
    expect(Member.parse(promoted.data)).toMatchObject({
      userId: laura.userId,
      role: 'manager',
      managedDepartmentIds: [sales],
      personId,
    })
    const asManager = (await laura.browser.call('getSession')).data
    expect(asManager).toMatchObject({ role: 'manager', personId })
    expect(asManager.grants).toContainEqual({ permission: 'office.edit', departmentIds: [sales] })

    await owner.browser.call('updateMember', {
      params,
      body: { role: 'manager', managedDepartmentIds: [support], personId },
    })
    expect((await laura.browser.call('getSession')).data.grants[0]?.departmentIds).toEqual([
      support,
    ])

    await owner.browser.call('updateMember', { params, body: employee })
    expect((await laura.browser.call('getSession')).data).toMatchObject({
      role: 'employee',
      personId: null,
      grants: [],
    })
    expect(await test.database.withOrg(orgId, (tx) => tx.$count(departmentManager))).toBe(0)
    const actions = (await auditOf(orgId)).filter(({ action }) => action === 'member.updated')
    expect(actions).toHaveLength(3)
    expect(actions[0]).toMatchObject({
      actor: { id: owner.userId },
      subject: { type: 'user', id: laura.userId, label: 'Laura' },
      data: { role: { from: 'employee', to: 'manager' }, managedDepartmentIds: [sales] },
    })
  })

  it('refuses what does not exist here, and says the same if it exists in another company', async () => {
    const { orgId, owner, sales, join } = await app.company()
    const theirs = await app.company('Otra')
    const theirRecord = await createRecord(test, theirs.orgId)
    const laura = await join('employee')
    const params = { userId: laura.userId }
    const said = new Map<string, Set<string>>()
    for (const [what, body] of [
      ['departamento', { role: 'manager', managedDepartmentIds: [theirs.sales], personId: null }],
      ['departamento', { role: 'manager', managedDepartmentIds: [randomUUID()], personId: null }],
      ['departamento', { role: 'manager', managedDepartmentIds: ['ventas'], personId: null }],
      ['ficha', { ...employee, personId: theirRecord }],
      ['ficha', { ...employee, personId: randomUUID() }],
      ['ficha', { ...employee, personId: 'laura' }],
      ['papel', { ...employee, managedDepartmentIds: [sales] }],
    ] as const) {
      const answer = await owner.browser.call('updateMember', {
        params,
        body: { ...body, managedDepartmentIds: [...body.managedDepartmentIds] },
      })
      expect([answer.status, answer.error?.code], what).toEqual([400, 'invalid'])
      said.set(what, (said.get(what) ?? new Set()).add(JSON.stringify(answer.data)))
    }
    expect([...said.values()].map((answers) => answers.size)).toEqual([1, 1, 1])
    expect(await roleOf(orgId, laura.userId)).toBe('employee')
  })

  it('does not find an account of another company, and leaves it as it was', async () => {
    const [{ owner }, theirs] = [await app.company(), await app.company('Otra')]
    const stranger = await theirs.join('employee')
    const said = new Set<string>()
    for (const userId of [stranger.userId, randomUUID(), 'nadie']) {
      const update = await owner.browser.call('updateMember', {
        params: { userId },
        body: { ...employee, role: 'admin' },
      })
      const remove = await owner.browser.call('removeMember', { params: { userId } })
      expect([update.status, remove.status], userId).toEqual([404, 404])
      said.add(JSON.stringify([update.data, remove.data]))
    }
    expect(said.size).toBe(1)
    expect(await roleOf(theirs.orgId, stranger.userId)).toBe('employee')
  })

  it('gives a record to one account only', async () => {
    const { owner, sales, join } = await app.company()
    const [laura, other] = [await join('employee', { worksIn: sales }), await join('employee')]
    const { status, error } = await owner.browser.call('updateMember', {
      params: { userId: other.userId },
      body: { ...employee, personId: laura.personId },
    })
    expect([status, error?.code]).toEqual([409, 'conflict'])
    expect((await laura.browser.call('getSession')).data.personId).toBe(laura.personId)
  })
})

describe('the owners', () => {
  it('are named, changed and removed only by another owner', async () => {
    const { orgId, owner, join } = await app.company()
    const [admin, laura] = [await join('admin'), await join('employee')]
    const asAdmin = (userId: string, role: 'owner' | 'admin') =>
      admin.browser.call('updateMember', { params: { userId }, body: { ...employee, role } })
    expect((await asAdmin(laura.userId, 'owner')).status, 'nombrar').toBe(403)
    expect((await asAdmin(admin.userId, 'owner')).status, 'nombrarse').toBe(403)
    expect((await asAdmin(owner.userId, 'admin')).status, 'degradar').toBe(403)
    const params = { userId: owner.userId }
    expect((await admin.browser.call('removeMember', { params })).status, 'quitar').toBe(403)
    expect(await roleOf(orgId, owner.userId)).toBe('owner')

    const named = await owner.browser.call('updateMember', {
      params: { userId: admin.userId },
      body: { ...employee, role: 'owner' },
    })
    expect(named.status).toBe(200)
    expect((await admin.browser.call('removeMember', { params })).status).toBe(200)
    expect(await roleOf(orgId, owner.userId)).toBeNull()
  })

  it('never run out: the last one can neither step down nor leave', async () => {
    const { orgId, owner } = await app.company()
    const params = { userId: owner.userId }
    const down = await owner.browser.call('updateMember', { params, body: employee })
    const out = await owner.browser.call('removeMember', { params })
    expect([down.status, out.status]).toEqual([409, 409])
    expect(down.error?.message).toMatch(/propietari/)
    expect(await roleOf(orgId, owner.userId)).toBe('owner')
  })

  it('never run out, not even when two of them remove each other at the same time', async () => {
    for (let round = 0; round < 4; round++) {
      const { orgId, owner, join } = await app.company()
      const second = await join('owner')
      const results = await Promise.all([
        owner.browser.call('removeMember', { params: { userId: second.userId } }),
        second.browser.call('removeMember', { params: { userId: owner.userId } }),
        owner.browser.call('updateMember', { params: { userId: owner.userId }, body: employee }),
      ])
      const owners = await test.accounts.db.$count(
        member,
        and(eq(member.organizationId, orgId), eq(member.role, 'owner')),
      )
      expect(owners, results.map(({ status }) => status).join(' ')).toBeGreaterThanOrEqual(1)
    }
  })
})

describe('taking the access away', () => {
  it('counts from the next request, and the record stays without an account', async () => {
    const { orgId, owner, sales, join } = await app.company()
    const nuria = await join('manager', { name: 'Nuria', manages: [sales], worksIn: sales })
    expect((await nuria.browser.call('getSnapshot')).status).toBe(200)

    const params = { userId: nuria.userId }
    expect((await owner.browser.call('removeMember', { params })).data).toEqual({ ok: true })
    for (const name of ['getSnapshot', 'getSession'] as const) {
      const { status, error } = await nuria.browser.call(name)
      expect([status, error?.code], name).toEqual([403, 'not_member'])
    }
    expect((await nuria.browser.open()).data).toMatchObject({
      organization: null,
      organizations: [],
      grants: [],
    })
    const records = await test.database.withOrg(orgId, (tx) => tx.select().from(person))
    expect(records).toMatchObject([{ id: nuria.personId, name: 'Nuria', userId: null }])
    expect(await test.database.withOrg(orgId, (tx) => tx.$count(departmentManager))).toBe(0)
    expect((await auditOf(orgId)).at(-1)).toMatchObject({
      action: 'member.removed',
      actor: { id: owner.userId },
      subject: { type: 'user', id: nuria.userId, label: 'Nuria' },
    })
    expect((await owner.browser.call('removeMember', { params })).status).toBe(404)
  })

  it('does not touch their other companies', async () => {
    const [ours, theirs] = [await app.company('Nuestra'), await app.company('Otra')]
    const laura = await ours.join('employee')
    await test.accounts.db
      .insert(member)
      .values({ organizationId: theirs.orgId, userId: laura.userId, role: 'auditor' })
    await ours.owner.browser.call('removeMember', { params: { userId: laura.userId } })
    expect((await laura.browser.call('getSession')).data).toMatchObject({
      organization: { name: 'Otra' },
      role: 'auditor',
    })
  })

  it('takes with it the invitations of whoever could invite: they are not a way back', async () => {
    const { orgId, owner, join } = await app.company()
    const statuses = async () => {
      const rows = await test.accounts.db
        .select({ status: invitation.status })
        .from(invitation)
        .where(eq(invitation.organizationId, orgId))
        .orderBy(invitation.createdAt)
      return rows.map(({ status }) => status)
    }
    const [leaves, steps] = [await join('admin'), await join('admin')]
    for (const { browser } of [leaves, steps, owner]) {
      const body = { ...employee, role: 'admin' as const, email: `${randomUUID()}@prueba.example` }
      expect((await browser.call('createInvitation', { body })).status).toBe(200)
    }
    await owner.browser.call('removeMember', { params: { userId: leaves.userId } })
    expect(await statuses()).toEqual(['canceled', 'pending', 'pending'])
    await owner.browser.call('updateMember', { params: { userId: steps.userId }, body: employee })
    expect(await statuses()).toEqual(['canceled', 'canceled', 'pending'])
  })
})

describe('whoever loses the role while their request is on its way', () => {
  it('is asked again when it is about to be done', async () => {
    const { orgId, join } = await app.company()
    const [late, laura] = [await join('employee'), await join('employee')]
    // What the request carried: the session of an admin, read just before somebody took it away.
    const session = { user: { id: late.userId, name: late.name, email: late.email } }
    const context = { orgId, session, actor: { type: 'user', id: late.userId, label: late.name } }
    const change = updateMember(test.accounts, context as never, laura.userId, {
      ...employee,
      role: 'admin',
    })
    await expect(change).rejects.toMatchObject({ code: 'forbidden' })
    const removal = removeMember(test.accounts, context as never, laura.userId)
    await expect(removal).rejects.toMatchObject({ code: 'forbidden' })
    expect(await roleOf(orgId, laura.userId)).toBe('employee')
  })
})

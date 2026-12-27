import { randomUUID } from 'node:crypto'
import { Permission, Session } from '@office/contracts/api'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { member, organization } from '../../src/accounts/tables.ts'
import { auditLog } from '../../src/modules/audit/tables.ts'
import { openTestApp, type TestApp } from './app.ts'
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

describe('creating a company', () => {
  it('leaves you as its owner, inside it and with its orchestrator, in one go', async () => {
    const { browser, userId, name } = await app.signedIn()
    const created = await browser.call('createOrganization', { body: { name: '  Taller Sur  ' } })
    expect(created.status).toBe(200)
    const session = Session.parse(created.data)
    expect(session).toMatchObject({ organization: { name: 'Taller Sur' }, role: 'owner' })
    expect(session.organizations).toEqual([session.organization])
    expect(session.grants).toEqual(
      Permission.options.map((permission) => ({ permission, departmentIds: null })),
    )
    expect((await browser.call('getSession')).data).toEqual(session)

    const { data: office } = await browser.call('getSnapshot')
    expect(office.agents).toMatchObject([
      { name: 'Orquestador', orchestrator: true, departmentId: null, state: 'idle' },
    ])
    const log = await test.database.withOrg(session.organization?.id ?? '', (tx) =>
      tx.select().from(auditLog),
    )
    expect(log).toMatchObject([
      { action: 'organization.created', actor: { type: 'user', id: userId, label: name } },
    ])
  })

  it('leaves nothing at all when any of it fails', async () => {
    const { browser, userId } = await app.signedIn()
    const admin = await test.connect('admin')
    const before = await test.accounts.db.$count(organization)
    await admin.query('ALTER TABLE agent_state ADD CONSTRAINT roto CHECK (false) NOT VALID')
    try {
      const { status } = await browser.call('createOrganization', { body: { name: 'A medias' } })
      expect(status).toBe(500)
    } finally {
      await admin.query('ALTER TABLE agent_state DROP CONSTRAINT roto')
    }
    expect(await test.accounts.db.$count(organization)).toBe(before)
    expect(await test.accounts.db.$count(member, eq(member.userId, userId))).toBe(0)
    expect((await browser.call('getSession')).data.organization).toBeNull()
  })

  it('does not say whether another company already has that name', async () => {
    const slugs = []
    for (const { browser } of [await app.signedIn(), await app.signedIn()]) {
      const { data, status } = await browser.call('createOrganization', {
        body: { name: 'Ñandú & Cía.' },
      })
      expect(status).toBe(200)
      slugs.push(data.organization?.slug)
    }
    expect(slugs[0]).toMatch(/^nandu-cia-[a-z0-9]+$/)
    expect(slugs[1]).toMatch(/^nandu-cia-[a-z0-9]+$/)
    expect(slugs[0]).not.toBe(slugs[1])
    const { browser } = await app.signedIn()
    const odd = await browser.call('createOrganization', { body: { name: '株式会社' } })
    expect(odd.data.organization?.slug).toMatch(/^empresa-[a-z0-9]+$/)
  })
})

describe('changing company', () => {
  it('changes what you see and what you can do, for whoever belongs to several', async () => {
    const [ours, theirs] = [await app.company('Nuestra'), await app.company('Suya')]
    const { browser, userId } = ours.owner
    await test.accounts.db
      .insert(member)
      .values({ organizationId: theirs.orgId, userId, role: 'auditor' })

    const moved = await browser.call('switchOrganization', {
      body: { organizationId: theirs.orgId },
    })
    expect(moved.data).toMatchObject({ organization: { name: 'Suya' }, role: 'auditor' })
    expect(moved.data.organizations.map(({ name }) => name)).toEqual(['Nuestra', 'Suya'])
    expect(moved.data.grants.map(({ permission }) => permission)).toEqual([
      'audit.read',
      'work.read',
    ])
    expect((await browser.call('getSession')).data).toEqual(moved.data)

    await test.accounts.db
      .delete(member)
      .where(and(eq(member.organizationId, theirs.orgId), eq(member.userId, userId)))
    const back = await browser.call('getSession')
    expect(back.data, 'fuera de esa empresa, sigue en la que le queda').toMatchObject({
      organization: { name: 'Nuestra' },
      role: 'owner',
    })
  })

  it('answers the same for a company that is not yours and for one that does not exist', async () => {
    const [ours, theirs] = [await app.company('Nuestra'), await app.company('Suya')]
    const { browser } = ours.owner
    const answers = []
    for (const organizationId of [theirs.orgId, randomUUID(), 'no-es-un-uuid']) {
      const { status, data } = await browser.call('switchOrganization', {
        body: { organizationId },
      })
      expect(status, organizationId).toBe(404)
      answers.push(JSON.stringify(data))
    }
    expect(new Set(answers).size).toBe(1)
    expect((await browser.call('getSession')).data.organization?.name).toBe('Nuestra')
  })

  it('only moves this session, not the ones open elsewhere', async () => {
    const [ours, theirs] = [await app.company('Nuestra'), await app.company('Suya')]
    const { email, userId, browser } = ours.owner
    await test.accounts.db
      .insert(member)
      .values({ organizationId: theirs.orgId, userId, role: 'admin' })
    const phone = app.browser()
    await phone.signIn(email)
    await phone.call('switchOrganization', { body: { organizationId: theirs.orgId } })
    expect((await phone.call('getSession')).data.organization?.name).toBe('Suya')
    expect((await browser.call('getSession')).data.organization?.name).toBe('Nuestra')
  })
})

describe('without a company', () => {
  it('there is nothing to see yet, and it says why', async () => {
    const { browser } = await app.signedIn()
    for (const name of ['getPlan', 'getSnapshot', 'listEvents'] as const) {
      const { status, error } = await browser.call(name)
      expect([status, error?.message], name).toEqual([
        403,
        'Tu cuenta no pertenece a ninguna empresa.',
      ])
    }
  })
})

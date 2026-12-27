import { randomUUID } from 'node:crypto'
import {
  EVENT_STREAM_PATH,
  inOrganization,
  ORGANIZATION_HEADER,
  Permission,
  Session,
} from '@office/contracts/api'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { invitation, member, organization } from '../../src/accounts/tables.ts'
import { auditLog } from '../../src/modules/audit/tables.ts'
import { openTestApp, type TestApp, type TestCompany } from './app.ts'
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

/** Somebody of the first company who is in the second one as well. */
async function inBoth(role: 'admin' | 'auditor' = 'admin') {
  const [ours, theirs] = [await app.company('Nuestra'), await app.company('Suya')]
  const { browser, userId, email } = ours.owner
  await test.accounts.db.insert(member).values({ organizationId: theirs.orgId, userId, role })
  const leave = ({ orgId }: TestCompany) =>
    test.accounts.db
      .delete(member)
      .where(and(eq(member.organizationId, orgId), eq(member.userId, userId)))
  return { ours, theirs, browser, userId, email, leave }
}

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

  it('can be done a few times a day by each account, and only the ones that exist count', async () => {
    const { browser } = await app.signedIn()
    const create = (name: string) => browser.call('createOrganization', { body: { name } })
    const admin = await test.connect('admin')
    await admin.query('ALTER TABLE agent_state ADD CONSTRAINT roto CHECK (false) NOT VALID')
    try {
      for (const name of ['', 'Fallida', 'Fallida']) {
        expect((await create(name)).status).toBeGreaterThanOrEqual(400)
      }
    } finally {
      await admin.query('ALTER TABLE agent_state DROP CONSTRAINT roto')
    }
    for (let i = 1; i <= 5; i++) expect((await create(`Empresa ${i}`)).status, `${i}`).toBe(200)
    const { status, error } = await create('Empresa 6')
    expect([status, error?.code]).toEqual([429, 'rate_limited'])
    expect(error?.message).toMatch(/24 horas/)
    expect((await browser.open()).data.organizations).toHaveLength(5)
    const other = await app.signedIn()
    const body = { name: 'De otra cuenta' }
    expect((await other.browser.call('createOrganization', { body })).status).toBe(200)
  })
})

describe('the company of a request', () => {
  it('is the one it says, whatever other windows of the same person do', async () => {
    const { ours, theirs, browser, userId } = await inBoth()
    const window = browser.anotherWindow()
    expect((await browser.open()).data.organization?.name).toBe('Nuestra')
    const body = { organizationId: theirs.orgId }
    expect((await window.call('switchOrganization', { body })).status).toBe(200)
    expect((await window.call('getSession')).data.organization?.name).toBe('Suya')

    // The first window is still looking at its own: what it asks for is done there.
    const invite = { role: 'employee' as const, managedDepartmentIds: [], personId: null }
    for (const page of [browser, window]) {
      const email = `pedida-en.${page.company}@prueba.example`
      const { status } = await page.call('createInvitation', { body: { ...invite, email } })
      expect(status).toBe(200)
    }
    const made = await test.accounts.db
      .select()
      .from(invitation)
      .where(eq(invitation.inviterId, userId))
      .orderBy(invitation.createdAt)
    expect(made.map(({ organizationId, email }) => [organizationId, email])).toEqual(
      [ours, theirs].map(({ orgId }) => [orgId, `pedida-en.${orgId}@prueba.example`]),
    )
    expect((await browser.call('getSession')).data).toMatchObject({
      organization: { name: 'Nuestra' },
      role: 'owner',
    })
  })

  it('is never another one: whoever loses it while looking at it is told', async () => {
    const { theirs, browser, leave } = await inBoth()
    await browser.call('switchOrganization', { body: { organizationId: theirs.orgId } })
    expect((await browser.call('getSession')).data.organization?.name).toBe('Suya')
    await leave(theirs)

    for (const name of ['getSession', 'getPlan', 'getSnapshot', 'listMembers'] as const) {
      const { status, error } = await browser.call(name)
      expect([status, error?.code], name).toEqual([403, 'not_member'])
    }
    // Starting again is another matter: nobody is looking at anything yet.
    expect((await browser.open()).data).toMatchObject({
      organization: { name: 'Nuestra' },
      organizations: [{ name: 'Nuestra' }],
      role: 'owner',
    })
  })

  it('gets the same answer when it is of others, when it does not exist and when it makes no sense', async () => {
    const [{ owner }, theirs] = [await app.company('Nuestra'), await app.company('Suya')]
    const asked = [theirs.orgId, randomUUID(), 'no-es-un-uuid', `${theirs.orgId},${theirs.orgId}`]
    for (const path of ['/api/session', '/api/office/snapshot', '/api/members']) {
      const said = new Set<string>()
      for (const organizationId of asked) {
        const { status, data } = await owner.browser.request('GET', path, undefined, {
          [ORGANIZATION_HEADER]: organizationId,
        })
        expect(status, `${path} ${organizationId}`).toBe(403)
        said.add(JSON.stringify(data))
      }
      expect(said.size, path).toBe(1)
      expect([...said][0]).toContain('not_member')
    }
    for (const organizationId of asked) {
      const path = inOrganization(EVENT_STREAM_PATH, organizationId)
      const { status, error } = await owner.browser.request('GET', path)
      expect([status, error?.code], path).toEqual([403, 'not_member'])
    }
  })

  it('has to be said, and where each route reads it', async () => {
    const { owner, orgId } = await app.company()
    const { browser } = owner
    const header = { [ORGANIZATION_HEADER]: orgId }
    for (const [path, headers] of [
      ['/api/office/snapshot', {}],
      ['/api/office/snapshot', { [ORGANIZATION_HEADER]: '' }],
      [inOrganization('/api/office/snapshot', orgId), {}],
      [EVENT_STREAM_PATH, {}],
      [EVENT_STREAM_PATH, header],
    ] as const) {
      const { status, error } = await browser.request('GET', path, undefined, headers)
      expect([status, error?.code], path).toEqual([400, 'invalid'])
      expect(error?.message).toMatch(/empresa/)
    }
    expect((await browser.request('GET', '/api/session')).status, 'para empezar, no').toBe(200)
  })

  it('does not get in the way of whoever leaves, or goes to another one', async () => {
    const { ours, theirs, browser, leave } = await inBoth()
    await browser.open()
    await leave(ours)
    const lost = { [ORGANIZATION_HEADER]: ours.orgId }
    const body = { organizationId: theirs.orgId }
    const moved = await browser.request('PUT', '/api/session/organization', body, lost)
    expect(moved.status).toBe(200)
    expect((await browser.request('POST', '/api/auth/sign-out', undefined, lost)).status).toBe(200)
  })

  it('is asked for in the documentation of each route that needs it', async () => {
    const { data } = await app.browser().request('GET', '/api/openapi.json')
    const { paths } = data as { paths: Record<string, Record<string, Described>> }
    interface Described {
      parameters?: { in: string; name: string; required?: boolean }[]
    }
    const asks = (method: string, path: string) =>
      paths[path]?.[method]?.parameters?.filter(({ in: where }) => where === 'header') ?? []
    const header = { in: 'header', name: ORGANIZATION_HEADER }
    expect(asks('get', '/api/members')).toMatchObject([{ ...header, required: true }])
    expect(asks('put', '/api/office/plan')).toMatchObject([{ ...header, required: true }])
    expect(asks('get', '/api/session')).toMatchObject([{ ...header, required: false }])
    expect(asks('post', '/api/organizations')).toEqual([])
    expect(asks('post', '/api/auth/sign-in/email')).toEqual([])
  })
})

describe('changing company', () => {
  it('changes what you see and what you can do, for whoever belongs to several', async () => {
    const { theirs, browser } = await inBoth('auditor')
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
    const { theirs, browser, email } = await inBoth()
    const phone = app.browser()
    await phone.signIn(email)
    await phone.call('switchOrganization', { body: { organizationId: theirs.orgId } })
    expect((await phone.open()).data.organization?.name).toBe('Suya')
    expect((await browser.open()).data.organization?.name).toBe('Nuestra')
  })
})

describe('without a company', () => {
  it('there is nothing to see yet, and the session says why', async () => {
    const { browser } = await app.signedIn()
    expect((await browser.call('getSession')).data).toMatchObject({
      organization: null,
      organizations: [],
      role: null,
      grants: [],
    })
    for (const name of ['getPlan', 'getSnapshot', 'listEvents'] as const) {
      const { status, error } = await browser.call(name)
      expect([status, error?.code], name).toEqual([400, 'invalid'])
    }
  })
})

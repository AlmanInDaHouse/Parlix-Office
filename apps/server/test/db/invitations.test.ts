import { randomUUID } from 'node:crypto'
import { Invitation, type InvitationInput, InvitationPreview } from '@office/contracts/api'
import { and, eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { invitation, member, user } from '../../src/accounts/tables.ts'
import { auditLog } from '../../src/modules/audit/tables.ts'
import { department } from '../../src/modules/org/tables.ts'
import { outbox } from '../../src/outbox/tables.ts'
import { createRecord, linkIn, openTestApp, type TestApp, type TestCompany, WEB } from './app.ts'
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

const DAY = 86_400_000
const employee = { role: 'employee' as const, managedDepartmentIds: [], personId: null }
const invite = (company: TestCompany, body: InvitationInput) =>
  company.owner.browser.call('createInvitation', { body })
/** Someone with an account and no company, invited to this one. */
async function invited(company: TestCompany, input: Partial<InvitationInput> = {}) {
  const guest = await app.signedIn({ name: 'Iván Invitado' })
  const { data, status } = await invite(company, { ...employee, email: guest.email, ...input })
  if (status !== 200) throw new Error(`No se ha podido invitar: ${status}`)
  const params = { invitationId: data.id }
  return {
    ...guest,
    invitation: data,
    accept: () => guest.browser.call('acceptInvitation', { params }),
  }
}
const isInside = async ({ orgId }: TestCompany, userId: string) =>
  (await test.accounts.db.$count(
    member,
    and(eq(member.organizationId, orgId), eq(member.userId, userId)),
  )) === 1
const statusOf = async (id: string) =>
  (await test.accounts.db.select().from(invitation).where(eq(invitation.id, id)))[0]?.status

describe('inviting', () => {
  it('writes the invitation, its mail and its trace in one go', async () => {
    const company = await app.company('Brisa')
    const personId = await createRecord(test, company.orgId)
    const input = { role: 'manager' as const, managedDepartmentIds: [company.sales], personId }
    const { data, status } = await invite(company, {
      ...input,
      email: 'Laura.Nueva@prueba.example',
    })
    expect(status).toBe(200)
    expect(Invitation.parse(data)).toMatchObject({
      ...input,
      email: 'laura.nueva@prueba.example',
      status: 'pending',
      invitedBy: 'Olga Dueña',
    })
    const days = (Date.parse(data.expiresAt) - Date.now()) / DAY
    expect(days).toBeGreaterThan(6.9)
    expect(days).toBeLessThan(7.1)
    expect((await company.owner.browser.call('listInvitations')).data.invitations).toEqual([data])

    const [mail, ...rest] = await test.database.withOrg(company.orgId, (tx) =>
      tx.select().from(outbox),
    )
    expect(rest).toEqual([])
    expect(mail).toMatchObject({ idempotencyKey: `invitation:${data.id}`, status: 'pending' })
    expect(mail?.message.to).toBe('laura.nueva@prueba.example')
    expect(mail?.message.subject).toContain('Brisa')
    expect(mail?.message.text).toContain(company.owner.email)
    expect(linkIn(mail?.message)).toBe(`${WEB}/invitacion/${data.id}`)

    const log = await test.database.withOrg(company.orgId, (tx) =>
      tx.select().from(auditLog).orderBy(auditLog.at),
    )
    expect(log.at(-1)).toMatchObject({
      action: 'invitation.created',
      actor: { id: company.owner.userId },
      subject: { type: 'invitation', id: data.id, label: 'laura.nueva@prueba.example' },
    })
  })

  it('does not write twice to anyone, nor to whoever is already inside', async () => {
    const company = await app.company()
    const inside = await company.join('employee')
    const email = 'repetida@prueba.example'
    const results = await Promise.all(
      [email, email, 'REPETIDA@prueba.example'].map((to) =>
        invite(company, { ...employee, email: to }),
      ),
    )
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409, 409])
    expect((await invite(company, { ...employee, email: inside.email })).status).toBe(409)
    expect(await test.database.withOrg(company.orgId, (tx) => tx.$count(outbox))).toBe(1)
  })

  it('can be done again once the first one is over', async () => {
    const company = await app.company()
    const email = 'otra.vez@prueba.example'
    const { data: first } = await invite(company, { ...employee, email })
    await test.accounts.db
      .update(invitation)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(invitation.id, first.id))
    const { data: second, status } = await invite(company, { ...employee, email })
    expect(status).toBe(200)
    const { data } = await company.owner.browser.call('listInvitations')
    expect(data.invitations.map((row) => [row.id, row.status])).toEqual([
      [second.id, 'pending'],
      [first.id, 'expired'],
    ])
  })

  it('has a limit for each company and day, and what goes wrong neither counts nor gets in anybody’s way', async () => {
    const [company, other] = [await app.company(), await app.company('Otra')]
    // What a day of inviting leaves, without writing a hundred mails.
    for (let i = 0; i < 98; i++) {
      await app.auth.limits.count('invitation/company', company.orgId)
    }
    const email = 'muy.pedida@prueba.example'
    const admin = await test.connect('admin')
    await admin.query('ALTER TABLE outbox ADD CONSTRAINT roto CHECK (false) NOT VALID')
    try {
      for (const _twice of [1, 2]) {
        expect((await invite(company, { ...employee, email })).status).toBe(500)
      }
    } finally {
      await admin.query('ALTER TABLE outbox DROP CONSTRAINT roto')
    }
    const inside = await company.join('employee')
    for (const [expected, body] of [
      [400, { ...employee, email: 'esto no es un correo' }],
      [400, { ...employee, email, managedDepartmentIds: [company.sales] }],
      [400, { ...employee, email, personId: randomUUID() }],
      [409, { ...employee, email: inside.email }],
    ] as const) {
      const input = { ...body, managedDepartmentIds: [...body.managedDepartmentIds] }
      expect((await invite(company, input)).status, JSON.stringify(body)).toBe(expected)
    }
    expect((await invite(company, { ...employee, email })).status, 'la 99').toBe(200)
    expect((await invite(company, { ...employee, email: 'b@prueba.example' })).status).toBe(200)
    // Neither another address nor another mailbox of the same one is a way round it.
    for (const address of ['c@prueba.example', 'muy.pedida+1@prueba.example']) {
      const { status, error } = await invite(company, { ...employee, email: address })
      expect([status, error?.code], address).toEqual([429, 'rate_limited'])
      expect(error?.message).toMatch(/24 horas/)
    }
    expect(await test.database.withOrg(company.orgId, (tx) => tx.$count(outbox))).toBe(2)
    expect((await invite(other, { ...employee, email })).status, 'a otra empresa no le toca').toBe(
      200,
    )
  })

  it('cannot fill the inbox of one person, inviting and cancelling', async () => {
    const [company, other] = [await app.company(), await app.company('Otra')]
    const inviteAndCancel = async (email: string) => {
      const { status, data, error } = await invite(company, { ...employee, email })
      if (status !== 200) return { status, error }
      const params = { invitationId: data.id }
      return company.owner.browser.call('cancelInvitation', { params })
    }
    for (const which of ['', '', '+trabajo', '+otra.vez', '']) {
      expect((await inviteAndCancel(`paciente${which}@prueba.example`)).status, which).toBe(200)
    }
    for (const email of ['paciente@prueba.example', 'Paciente+mas@prueba.example']) {
      const { status, error } = await inviteAndCancel(email)
      expect([status, error?.code], email).toEqual([429, 'rate_limited'])
      expect(error?.message).toMatch(/a este correo.*24 horas/)
    }
    const email = 'paciente@prueba.example'
    expect((await inviteAndCancel('otra.persona@prueba.example')).status).toBe(200)
    expect((await invite(other, { ...employee, email })).status, 'otra empresa').toBe(200)
  })

  it('gives only what exists in the company, and never the ownership', async () => {
    const [company, theirs] = [await app.company(), await app.company('Otra')]
    const taken = await company.join('employee', { worksIn: company.sales })
    const email = 'nueva@prueba.example'
    const attempts: [number, object][] = [
      [400, { ...employee, role: 'owner' }],
      [400, { ...employee, managedDepartmentIds: [company.sales] }],
      [400, { ...employee, role: 'manager', managedDepartmentIds: [theirs.sales] }],
      [400, { ...employee, personId: await createRecord(test, theirs.orgId) }],
      [409, { ...employee, personId: taken.personId }],
    ]
    for (const [expected, body] of attempts) {
      const { status } = await invite(company, { email, ...body } as InvitationInput)
      expect(status, JSON.stringify(body)).toBe(expected)
    }
    expect(await test.database.withOrg(company.orgId, (tx) => tx.$count(outbox))).toBe(0)
  })
})

describe('an invitation', () => {
  it('can be read by whoever has the link, before having an account', async () => {
    const company = await app.company('Brisa')
    const { data } = await invite(company, { ...employee, email: 'ana@prueba.example' })
    const params = { invitationId: data.id }
    const seen = await app.browser().call('previewInvitation', { params })
    expect(InvitationPreview.parse(seen.data)).toEqual({
      organizationName: 'Brisa',
      email: 'ana@prueba.example',
      role: 'employee',
      status: 'pending',
    })
    for (const invitationId of [randomUUID(), 'inventada']) {
      const { status } = await app.browser().call('previewInvitation', { params: { invitationId } })
      expect(status).toBe(404)
    }
  })
})

describe('accepting', () => {
  it('lets you in with the role, the departments and the record, and takes you there', async () => {
    const company = await app.company('Brisa')
    const personId = await createRecord(test, company.orgId)
    const guest = await invited(company, {
      role: 'manager',
      managedDepartmentIds: [company.support],
      personId,
    })
    const own = await guest.browser.call('createOrganization', { body: { name: 'La mía' } })
    expect(own.data.organization?.name).toBe('La mía')

    expect((await guest.accept()).data).toEqual({ ok: true })
    const { data: session } = await guest.browser.open()
    expect(session).toMatchObject({ organization: { name: 'Brisa' }, role: 'manager', personId })
    expect(session.grants[0]?.departmentIds).toEqual([company.support])
    expect(session.organizations).toHaveLength(2)
    const { data } = await company.owner.browser.call('listInvitations')
    expect(data.invitations).toMatchObject([{ status: 'accepted' }])
    const log = await test.database.withOrg(company.orgId, (tx) =>
      tx.select().from(auditLog).orderBy(auditLog.at),
    )
    expect(log.at(-1)).toMatchObject({ action: 'invitation.accepted', actor: { id: guest.userId } })
  })

  it('asks you to sign in, and with the address it was sent to', async () => {
    const company = await app.company()
    const guest = await invited(company)
    const params = { invitationId: guest.invitation.id }
    expect((await app.browser().call('acceptInvitation', { params })).status).toBe(401)
    const other = await app.signedIn()
    const refused = await other.browser.call('acceptInvitation', { params })
    expect([refused.status, refused.error?.code]).toEqual([403, 'forbidden'])
    expect(await isInside(company, other.userId)).toBe(false)
    expect(await statusOf(guest.invitation.id)).toBe('pending')
    expect((await guest.accept()).status, 'sigue valiendo para quien es').toBe(200)
  })

  it('asks for the address to be confirmed', async () => {
    const company = await app.company()
    const guest = await invited(company)
    const confirmed = (emailVerified: boolean) =>
      test.accounts.db.update(user).set({ emailVerified }).where(eq(user.id, guest.userId))
    await confirmed(false)
    expect((await guest.accept()).status).toBe(403)
    expect(await isInside(company, guest.userId)).toBe(false)
    await confirmed(true)
    expect((await guest.accept()).status).toBe(200)
  })

  it('works once, however many times it arrives at the same time', async () => {
    const company = await app.company()
    const guest = await invited(company)
    const results = await Promise.all([guest.accept(), guest.accept(), guest.accept()])
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409, 409])
    expect(await isInside(company, guest.userId)).toBe(true)

    const params = { userId: guest.userId }
    await company.owner.browser.call('removeMember', { params })
    expect((await guest.accept()).status, 'tampoco para volver').toBe(409)
    expect(await isInside(company, guest.userId)).toBe(false)
  })

  it('no longer works when it has expired or has been cancelled, and says which', async () => {
    const company = await app.company()
    const [late, dropped] = [await invited(company), await invited(company)]
    await test.accounts.db
      .update(invitation)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(invitation.id, late.invitation.id))
    const params = { invitationId: dropped.invitation.id }
    expect((await company.owner.browser.call('cancelInvitation', { params })).status).toBe(200)

    const [expired, cancelled] = [await late.accept(), await dropped.accept()]
    expect([expired.status, cancelled.status]).toEqual([409, 409])
    expect(expired.error?.message).toMatch(/caduc/)
    expect(cancelled.error?.message).toMatch(/anul/)
    for (const { userId } of [late, dropped]) expect(await isInside(company, userId)).toBe(false)
    const preview = await app.browser().call('previewInvitation', { params })
    expect(preview.data.status).toBe('cancelled')
  })

  it('gives what is left when part of what it gave is gone or taken', async () => {
    const company = await app.company()
    const personId = await createRecord(test, company.orgId)
    const guest = await invited(company, {
      role: 'manager',
      managedDepartmentIds: [company.sales, company.support],
      personId,
    })
    await test.database.withOrg(company.orgId, (tx) =>
      tx.delete(department).where(eq(department.id, company.sales)),
    )
    const faster = await company.join('employee')
    await company.owner.browser.call('updateMember', {
      params: { userId: faster.userId },
      body: { ...employee, personId },
    })
    expect((await guest.accept()).status).toBe(200)
    const { data: session } = await guest.browser.call('getSession')
    expect(session.personId, 'la ficha ya es de otra cuenta').toBeNull()
    expect(session.grants[0]?.departmentIds).toEqual([company.support])
  })
})

describe('cancelling', () => {
  it('is for the ones still waiting', async () => {
    const company = await app.company()
    const guest = await invited(company)
    const cancel = () =>
      company.owner.browser.call('cancelInvitation', {
        params: { invitationId: guest.invitation.id },
      })
    await guest.accept()
    expect((await cancel()).status, 'aceptada').toBe(409)
    expect(await statusOf(guest.invitation.id)).toBe('accepted')
    expect(await isInside(company, guest.userId)).toBe(true)

    const { data } = await invite(company, { ...employee, email: 'x@prueba.example' })
    const params = { invitationId: data.id }
    expect((await company.owner.browser.call('cancelInvitation', { params })).status).toBe(200)
    expect((await company.owner.browser.call('cancelInvitation', { params })).status).toBe(409)
  })

  it('does not reach the invitations of another company', async () => {
    const [ours, theirs] = [await app.company(), await app.company('Otra')]
    const guest = await invited(theirs)
    const said = new Set<string>()
    for (const invitationId of [guest.invitation.id, randomUUID(), 'inventada']) {
      const { status, data } = await ours.owner.browser.call('cancelInvitation', {
        params: { invitationId },
      })
      expect(status).toBe(404)
      said.add(JSON.stringify(data))
    }
    expect(said.size).toBe(1)
    expect(await statusOf(guest.invitation.id)).toBe('pending')
    expect((await guest.accept()).status).toBe(200)
  })
})

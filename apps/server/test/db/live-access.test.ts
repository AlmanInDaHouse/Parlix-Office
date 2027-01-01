import { randomUUID } from 'node:crypto'
import { inspect } from 'node:util'
import { EVENT_STREAM_PATH, inOrganization } from '@office/contracts/api'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { member, session } from '../../src/accounts/tables.ts'
import { setAgentState } from '../../src/modules/agents/index.ts'
import { agent } from '../../src/modules/agents/tables.ts'
import { listen, openTestApp, type TestApp } from './app.ts'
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

const say = (orgId: string, detail: string) =>
  test.database.withOrg(orgId, async (tx) => {
    const [first] = await tx.select({ id: agent.id }).from(agent)
    const actor = { type: 'system' as const, id: null, label: 'Prueba' }
    await setAgentState(tx, { agentId: first?.id ?? '', state: 'working', actor, detail })
  })

/** Whoever loses it could read everything until then: if not, their not getting it would prove nothing. */
describe('the live channel of whoever loses the access', () => {
  it('is cut in seconds, without sending them anything else, and the others go on', async () => {
    const { orgId, owner, join } = await app.company()
    const laura = await join('auditor')
    const [hers, ours] = [await listen(laura.browser), await listen(owner.browser)]
    await say(orgId, 'antes')
    await expect.poll(() => hers.text()).toContain('antes')

    await owner.browser.call('removeMember', { params: { userId: laura.userId } })
    // And nothing else happens: it waits neither for the next event nor for the next beat.
    expect(await hers.cutWithin(3000)).not.toBeNull()
    await say(orgId, 'despues')
    expect(hers.text()).not.toContain('despues')
    await expect.poll(() => ours.text()).toContain('despues')
    expect(ours.isClosed()).toBe(false)
    const again = await laura.browser.raw('GET', inOrganization(EVENT_STREAM_PATH, orgId))
    expect(again.status, 'no se reconecta').toBe(403)
    await ours.close()
  })

  it('is cut as well when they sign out in another window', async () => {
    const { orgId, join } = await app.company()
    const laura = await join('auditor')
    const stream = await listen(laura.browser)
    expect((await laura.browser.anotherWindow().call('signOut')).status).toBe(200)
    await say(orgId, 'despues')
    expect(await stream.cutWithin(3000)).not.toBeNull()
    expect(stream.text()).not.toContain('despues')
  })

  it('goes on in its company when another window goes to a different one', async () => {
    const [ours, theirs] = [await app.company('Nuestra'), await app.company('Otra')]
    const { browser, userId } = ours.owner
    await test.accounts.db
      .insert(member)
      .values({ organizationId: theirs.orgId, userId, role: 'auditor' })
    const stream = await listen(browser)
    const window = browser.anotherWindow()
    await window.call('switchOrganization', { body: { organizationId: theirs.orgId } })
    const other = await listen(window)
    await say(ours.orgId, 'aqui')
    await say(theirs.orgId, 'alli')
    await expect.poll(() => stream.text()).toContain('aqui')
    await expect.poll(() => other.text()).toContain('alli')
    expect(
      [stream.text(), other.text()].map((text) => /aqui.*alli|alli.*aqui/s.test(text)),
    ).toEqual([false, false])
    expect([stream.isClosed(), other.isClosed()]).toEqual([false, false])
    await Promise.all([stream.close(), other.close()])
  })

  it('does not go on in a company with the numbers of another', async () => {
    const [ours, theirs] = [await app.company('Nuestra'), await app.company('Otra')]
    const { browser, userId } = ours.owner
    await test.accounts.db
      .insert(member)
      .values({ organizationId: theirs.orgId, userId, role: 'auditor' })
    const stream = await listen(browser)
    await expect.poll(() => stream.text()).toMatch(/^id: \S+$/m)
    const last = stream.text().match(/^id: (\S+)$/m)?.[1] ?? ''
    const goOnIn = (orgId: string) =>
      browser.raw('GET', inOrganization(EVENT_STREAM_PATH, orgId), undefined, {
        'last-event-id': last,
      })
    const same = await goOnIn(ours.orgId)
    expect(same.status, 'la misma empresa sigue donde estaba').toBe(200)
    await Promise.all([same.body?.cancel(), stream.close()])
    expect((await goOnIn(theirs.orgId)).status, 'la otra empieza de cero').toBe(409)
  })

  it('stays open for whoever keeps the access, whatever changes around them', async () => {
    const { orgId, owner, join } = await app.company()
    const [laura, other] = [await join('employee'), await join('employee')]
    const stream = await listen(laura.browser)
    await owner.browser.call('removeMember', { params: { userId: other.userId } })
    await owner.browser.call('updateMember', {
      params: { userId: laura.userId },
      body: { role: 'auditor', managedDepartmentIds: [], personId: null },
    })
    await say(orgId, randomUUID())
    expect(await stream.cutWithin(700)).toBeNull()
    await stream.close()
  })

  it('is cut when the session runs out by itself, at the next beat at the latest', async () => {
    const { orgId, join } = await app.company()
    const laura = await join('auditor')
    const stream = await listen(laura.browser)
    await test.accounts.db
      .update(session)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(session.userId, laura.userId))
    await say(orgId, 'despues')
    expect(await stream.cutWithin(3000)).not.toBeNull()
    expect(stream.text()).not.toContain('despues')
  })
})

describe('the live channel when the database fails', () => {
  it('ends, and says what failed in the console and nothing of what it was asked with', async () => {
    const { orgId, owner } = await app.company()
    const { db } = test.accounts
    const [open] = await db.select().from(session).where(eq(session.userId, owner.userId))
    const stream = await listen(owner.browser)
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    const admin = await test.connect('admin')
    await admin.query('ALTER TABLE auth.session RENAME COLUMN token TO other')
    try {
      await say(orgId, 'despues')
      expect(await stream.cutWithin(3000)).not.toBeNull()
    } finally {
      await admin.query('ALTER TABLE auth.session RENAME COLUMN other TO token')
    }
    const written = said.mock.calls
      .flat()
      .map((one) => inspect(one))
      .join('\n')
    said.mockRestore()
    expect(written).toContain(`GET ${EVENT_STREAM_PATH}`)
    expect(written).toContain('code 42703')
    expect(written).not.toContain(open?.token)
    expect(stream.text(), 'a quien escuchaba no se le cuenta').not.toMatch(/error|42703/)
  })
})

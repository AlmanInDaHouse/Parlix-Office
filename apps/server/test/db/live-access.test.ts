import { randomUUID } from 'node:crypto'
import { EVENT_STREAM_PATH } from '@office/contracts/api'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { member, session } from '../../src/accounts/tables.ts'
import { setAgentState } from '../../src/modules/agents/index.ts'
import { agent } from '../../src/modules/agents/tables.ts'
import { type Browser, openTestApp, type TestApp } from './app.ts'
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

/** Opens the live channel and keeps what arrives. `ended` says how long it took to be cut, or null. */
async function listen(browser: Browser) {
  const response = await browser.raw('GET', EVENT_STREAM_PATH)
  expect(response.status).toBe(200)
  const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader()
  if (!reader) throw new Error('El canal no tiene cuerpo')
  let text = ''
  let closed = false
  const finished = (async () => {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      text += value
    }
    closed = true
  })()
  return {
    text: () => text,
    isClosed: () => closed,
    /** Milliseconds until it is cut, or null when it is still open after waiting. */
    async cutWithin(limit: number) {
      const start = Date.now()
      const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), limit))
      return Promise.race([finished.then(() => Date.now() - start), late])
    },
    close: () => reader.cancel().catch(() => {}),
  }
}

const say = (orgId: string, detail: string) =>
  test.database.withOrg(orgId, async (tx) => {
    const [first] = await tx.select({ id: agent.id }).from(agent)
    const actor = { type: 'system' as const, id: null, label: 'Prueba' }
    await setAgentState(tx, { agentId: first?.id ?? '', state: 'working', actor, detail })
  })

describe('the live channel of whoever loses the access', () => {
  it('is cut in seconds, without sending them anything else, and the others go on', async () => {
    const { orgId, owner, join } = await app.company()
    const laura = await join('employee')
    const [hers, ours] = [await listen(laura.browser), await listen(owner.browser)]
    await say(orgId, 'antes')
    await expect.poll(() => hers.text()).toContain('antes')

    await owner.browser.call('removeMember', { params: { userId: laura.userId } })
    await say(orgId, 'despues')
    expect(await hers.cutWithin(3000)).not.toBeNull()
    expect(hers.text()).not.toContain('despues')
    await expect.poll(() => ours.text()).toContain('despues')
    expect(ours.isClosed()).toBe(false)
    expect((await laura.browser.raw('GET', EVENT_STREAM_PATH)).status, 'no se reconecta').toBe(403)
    await ours.close()
  })

  it('is cut as well when they sign out in another window', async () => {
    const { orgId, join } = await app.company()
    const laura = await join('employee')
    const stream = await listen(laura.browser)
    expect((await laura.browser.request('POST', '/api/auth/sign-out')).status).toBe(200)
    await say(orgId, 'despues')
    expect(await stream.cutWithin(3000)).not.toBeNull()
    expect(stream.text()).not.toContain('despues')
  })

  it('is cut when this session moves to another company: the page asks for the new one', async () => {
    const [ours, theirs] = [await app.company('Nuestra'), await app.company('Otra')]
    await test.accounts.db
      .insert(member)
      .values({ organizationId: theirs.orgId, userId: ours.owner.userId, role: 'employee' })
    const stream = await listen(ours.owner.browser)
    const body = { organizationId: theirs.orgId }
    await ours.owner.browser.call('switchOrganization', { body })
    await say(ours.orgId, 'despues')
    expect(await stream.cutWithin(3000)).not.toBeNull()
    expect(stream.text()).not.toContain('despues')
  })

  it('does not go on with the numbers of the company it was in before', async () => {
    const [ours, theirs] = [await app.company('Nuestra'), await app.company('Otra')]
    const { browser, userId } = ours.owner
    await test.accounts.db
      .insert(member)
      .values({ organizationId: theirs.orgId, userId, role: 'employee' })
    const stream = await listen(browser)
    await expect.poll(() => stream.text()).toMatch(/^id: \S+$/m)
    const last = stream.text().match(/^id: (\S+)$/m)?.[1] ?? ''
    const again = () => browser.raw('GET', EVENT_STREAM_PATH, undefined, { 'last-event-id': last })
    const same = await again()
    expect(same.status, 'la misma empresa sigue donde estaba').toBe(200)
    await same.body?.cancel()
    await browser.call('switchOrganization', { body: { organizationId: theirs.orgId } })
    expect((await again()).status, 'la otra empieza de cero').toBe(409)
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
    const laura = await join('employee')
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

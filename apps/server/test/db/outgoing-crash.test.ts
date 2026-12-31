import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { ensureOrganization } from '../../src/db/index.ts'
import { enqueueAccountMail, enqueueOutgoing } from '../../src/outbox/index.ts'
import { ASKS_FOR_THE_TURN } from './bench.ts'
import { createTestDatabase, type TestDatabase } from './harness.ts'
import { leaveWitness, mailpitPorts, mailsTo, newAddress, tidyUp } from './mailpit.ts'
import { startProcess, stopProcesses } from './processes.ts'
import { openProxy } from './proxy.ts'
import { closeServers, openDoor } from './smtp.ts'

const orgId = randomUUID()
const PATIENCE = { timeout: 25_000, interval: 50 }
let test: TestDatabase

beforeAll(async () => {
  test = await createTestDatabase({ flows: true })
  await ensureOrganization(test.config, { id: orgId, name: 'Prueba', slug: orgId })
  await leaveWitness()
})
afterAll(async () => {
  await stopProcesses()
  await closeServers()
  await tidyUp()
  await test?.destroy()
})

const messageTo = (to: string) => ({
  kind: 'mail' as const,
  to,
  subject: 'Prueba',
  text: 'Una línea.\n'.repeat(50),
  html: '<p>Una línea.</p>',
})
const write = (to: string) =>
  test.database.withOrg(orgId, (tx) => enqueueOutgoing(tx, to, messageTo(to)))
const startWorkerProcess = (env: Record<string, string>, ready = 'Worker en marcha') =>
  startProcess(
    'test/db/errand-process.ts',
    { PARLIX_DB_NAME: test.config.name, CHECK_EVERY_MS: '6000', ...env },
    ready,
  )

it('whatever happens to the one that sends it, each mail gets to Mailpit once', async () => {
  const admin = await test.connect('admin')
  const watcher = await test.connect('admin')
  const howTheyAre = async () => {
    const { rows } = await watcher.query<{ to: string; status: string; attempts: number }>(
      `SELECT message ->> 'to' AS to, status, attempts FROM outbox
         UNION ALL SELECT message ->> 'to', status, attempts FROM auth.outbox`,
    )
    return Object.fromEntries(rows.map(({ to, status, attempts }) => [to, [status, attempts]]))
  }
  // Where the ones that are going to have trouble believe that Mailpit is.
  const door = await openDoor(mailpitPorts().smtpPort)
  const PARLIX_SMTP_PORT = String(door.port)

  const [untold, half, unheard, unwritten, unbegun, link] = [
    newAddress('sin-decir'),
    newAddress('a-medias'),
    newAddress('sin-oir'),
    newAddress('sin-apuntar'),
    newAddress('sin-empezar'),
    newAddress('de-cuenta'),
  ]
  const first = await startWorkerProcess({ PARLIX_SMTP_PORT })
  door.hold(untold, 'nothing')
  door.hold(half, 'half')
  door.hold(unheard, 'unheard')
  door.hold(unwritten, 'nothing')
  door.hold(link, 'unheard')
  for (const to of [untold, half, unheard, unwritten]) await write(to)
  // The mail of an account goes by the same way.
  await enqueueAccountMail(test.accounts.db, link, messageTo(link))
  await expect.poll(() => door.stopped.size, PATIENCE).toBe(5)

  // This one gets there, and its sender hears it, but cannot write it down.
  await admin.query('BEGIN')
  await admin.query('SELECT FROM outbox WHERE idempotency_key = $1 FOR UPDATE', [unwritten])
  door.open(unwritten)
  const blocked = async () => {
    const query = "SELECT FROM pg_stat_activity WHERE datname = $1 AND wait_event_type = 'Lock'"
    return (await watcher.query(query, [test.config.name])).rowCount
  }
  await expect.poll(blocked, PATIENCE).toBe(1)
  // And this one waits for one of those four.
  await write(unbegun)

  const sending = ['sending', 1]
  expect(await howTheyAre()).toEqual({
    [untold]: sending,
    [half]: sending,
    [unheard]: sending,
    [unwritten]: sending,
    [link]: sending,
    [unbegun]: ['pending', 0],
  })
  await first.kill()
  await admin.query('ROLLBACK')
  door.open()

  const proxy = await openProxy(test.config)
  const PARLIX_PG_PORT = String(proxy.port)
  const second = await startWorkerProcess({ PARLIX_SMTP_PORT, PARLIX_PG_PORT })
  const third = startWorkerProcess({}, 'Este espera su turno')
  const settled = {
    [untold]: ['sent', 2],
    [half]: ['sent', 2],
    // Nobody sends again what is already there.
    [unheard]: ['sent', 1],
    [unwritten]: ['sent', 1],
    [link]: ['sent', 1],
    [unbegun]: ['sent', 1],
  }
  await expect.poll(howTheyAre, PATIENCE).toEqual(settled)

  // The second one loses its turn half way through another one, and does not get to know.
  const shared = newAddress('de-dos')
  door.hold(shared, 'nothing')
  await write(shared)
  await expect.poll(() => [...door.stopped], PATIENCE).toEqual([shared])
  await third
  expect(proxy.kill(ASKS_FOR_THE_TURN)).toBe(1)
  await expect.poll(howTheyAre, PATIENCE).toEqual({ ...settled, [shared]: ['sent', 2] })
  // By now the third one has sent it. When the second one can go on, it asks before it is too late.
  door.open(shared)
  await expect.poll(second.said, PATIENCE).toContain('ha perdido su turno')

  for (const to of [...Object.keys(settled), shared]) {
    expect(await mailsTo(to), to).toHaveLength(1)
  }
  expect(await howTheyAre()).toEqual({ ...settled, [shared]: ['sent', 2] })
  await second.kill()
  await proxy.close()
}, 60_000)

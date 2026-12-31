import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import type { Database, OrgTx } from '../../src/db/index.ts'
import type { Flow } from '../../src/flows/index.ts'
import { writeAudit } from '../../src/modules/audit/index.ts'

/** Leaves a mark in a table that only grows: whatever is done twice is seen twice. */
export const note = (tx: OrgTx, label: string) =>
  writeAudit(tx, {
    topic: 'work',
    actor: { type: 'system', id: null, label: 'Prueba' },
    action: 'test.note',
    text: 'ha dejado una nota',
    details: [],
    subject: { type: 'test', id: null, label },
  })

/** The marks of a company, in order. */
export const notesOf = (database: Database, orgId: string) =>
  database.withOrg(orgId, async (tx) => {
    const { rows } = await tx.execute<{ label: string }>(sql`
      SELECT subject->>'label' AS label FROM audit_log WHERE action = 'test.note' ORDER BY at`)
    return rows.map(({ label }) => label)
  })

/**
 * A flow with one of each kind of thing: it saves, asks outside, saves what it was told, waits for
 * somebody and saves again. Its first step gives something that would be different the second time.
 */
export const errand = (outside: string): Flow => ({
  name: 'test.errand',
  async run(flow, id) {
    const number = await flow.withOrg('first', async (tx) => {
      // Lets a test stop this step half way, by taking the lock first.
      await tx.execute(sql`SELECT pg_advisory_xact_lock_shared(hashtext(${id}))`)
      const number = randomUUID()
      await note(tx, `${id}: first, ${number}`)
      return number
    })
    const answer = await flow.step('outside', async () => (await fetch(`${outside}/${id}`)).text())
    await flow.withOrg('second', (tx) => note(tx, `${id}: second, ${answer}`))
    while (!(await flow.withOrg('look', (tx) => isAnswered(tx, id)))) await flow.waitForWake(3600)
    await flow.withOrg('third', (tx) => note(tx, `${id}: third`))
    await flow.withOrg('last', (tx) => note(tx, `${id}: number, ${number}`))
  },
})

/** What an errand that is over leaves behind, if nothing was lost nor done twice. */
export function expectOnce(notes: string[], id: string) {
  const own = notes.filter((label) => label.startsWith(`${id}: `))
  const number = own.find((label) => label.startsWith(`${id}: first, `))?.split(', ')[1]
  return {
    own: own.toSorted(),
    once: [
      `${id}: answered`,
      `${id}: first, ${number}`,
      // What the first step gave is still the same, although the process that got it is not there.
      `${id}: number, ${number}`,
      `${id}: second, hola`,
      `${id}: third`,
    ],
  }
}

/** What somebody answers is another mark. */
export const answer = (tx: OrgTx, id: string) => note(tx, `${id}: answered`)
async function isAnswered(tx: OrgTx, id: string) {
  const { rowCount } = await tx.execute(sql`
    SELECT 1 FROM audit_log WHERE action = 'test.note' AND subject->>'label' = ${`${id}: answered`}`)
  return rowCount === 1
}

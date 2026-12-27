import { DrizzleQueryError } from 'drizzle-orm'
import pg from 'pg'
import { afterEach, expect, it, vi } from 'vitest'
import * as z from 'zod'
import { report, SafeError } from '../../src/report.ts'

const written = vi.spyOn(console, 'error').mockImplementation(() => {})
afterEach(() => written.mockClear())
const said = () => written.mock.calls.flat().join('\n')

const SECRET = 'lo que nadie tiene que leer'

it('says what has failed, where and with which code, and not with what', () => {
  // As `pg` gives it: what the query was about comes in several places.
  const text = `duplicate key value violates unique constraint "outbox_key"`
  const cause = Object.assign(new pg.DatabaseError(text, 100, 'error'), {
    code: '23505',
    table: 'outbox',
    constraint: 'outbox_key',
    column: undefined,
    detail: `Key (message)=(${SECRET}) already exists.`,
    where: `PL/pgSQL: ${SECRET}`,
  })
  const query = 'insert into "outbox" ("message") values ($1)'
  report('POST /api/invitations', new DrizzleQueryError(query, [SECRET, 7], cause))
  for (const fact of ['POST /api/invitations', query, '23505', 'outbox_key', 'report.test.ts:']) {
    expect(said()).toContain(fact)
  }
  for (const other of [SECRET, 'undefined']) expect(said()).not.toContain(other)
})

it.each([
  ['a value that is not of its type', `invalid input syntax for type uuid: "${SECRET}"`],
  ['something that is not JSON', `Unexpected token 'h', "${SECRET}" is not valid JSON`],
  ['a query with what it was given', `Failed query: select $1\nparams: ${SECRET}`],
  ['a value that looks like a place', `params: uno\n    at ${SECRET} (${SECRET}.ts:1:1)\ny dos`],
])('leaves out %s', (_what, message) => {
  // Its stack goes on saying what it said at first.
  const changed = new Error(message)
  changed.message = `Algo más: ${changed.stack && message}`
  report('Algo', new Error(message))
  report('Algo', changed)
  report('Algo', new Error('arriba', { cause: new Error(message) }))
  report('Algo', Object.assign(new Error('arriba'), { code: message, table: message }))
  report('Algo', message)
  expect(said()).not.toContain(SECRET)
  expect(said()).toContain('report.test.ts:')
})

it('says the messages that are ours, because they are written to be read', () => {
  report('Algo', new Error('arriba', { cause: new SafeError('le falta un «await»') }))
  expect(said()).toContain('le falta un «await»')
  expect(said()).not.toContain('arriba')
})

it('says which part of an answer is not as it should, and not what there is in it', () => {
  const Answer = z.object({ rooms: z.array(z.string()), by: z.record(z.string(), z.number()) })
  const { error } = Answer.safeParse({ rooms: ['a', 7], by: { [SECRET]: SECRET } })
  report('GET /api/office/plan', error)
  expect(said()).toContain('invalid_type en rooms › 1')
  expect(said()).toContain('invalid_type en by › …')
  expect(said()).not.toContain(SECRET)
})

it('gets to the reason, and stops when there is no end to it', () => {
  const refused = Object.assign(new Error(SECRET), { code: 'ECONNREFUSED' })
  report('Algo', new Error('No', { cause: new TypeError('fetch failed', { cause: refused }) }))
  for (const fact of ['TypeError', 'ECONNREFUSED']) expect(said()).toContain(fact)

  const endless = new RangeError('se muerde la cola')
  endless.cause = endless
  report('Algo', endless)
  expect(said()).toContain('RangeError')
})

it('admits whatever somebody throws', () => {
  const things = [undefined, null, 7, { nada: SECRET }, Object.create(null), Symbol(SECRET)]
  for (const thrown of things) report('Algo', thrown)
  expect(written).toHaveBeenCalledTimes(things.length)
  expect(said()).not.toContain(SECRET)
})

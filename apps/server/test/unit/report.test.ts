import { DrizzleQueryError } from 'drizzle-orm'
import pg from 'pg'
import { afterEach, expect, it, vi } from 'vitest'
import * as z from 'zod'
import { describe, report, SafeError } from '../../src/report.ts'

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

it('says how an answer is not as it should, and not where: somebody may have put a name there', () => {
  const Contacts = z.object({ by: z.record(z.string(), z.object({ phone: z.string() })) })
  const answer = (value: unknown) => {
    try {
      Contacts.parse(value)
    } catch (error) {
      report('GET /api/contacts', error)
    }
  }
  const keys = ['Marta', '600123456', '12345678Z', 'ES9121000418450200051332', SECRET]
  for (const key of keys) answer({ by: { [key]: { phone: 7 } } })
  for (const key of keys) expect(said()).not.toContain(key)
  // Only how deep it is, and which code of ours was looking at it.
  expect(said()).toContain('invalid_type en … › … › …')
  expect(said()).toContain('report.test.ts:')
  answer(7)
  expect(said()).toContain('invalid_type en el conjunto')
})

it('says what others say only if it cannot be of anybody', () => {
  const said = (facts: object) => describe(Object.assign(new Error('x'), facts)).split('\n')[0]
  // What for Postgres is a column of ours, for whoever reads a file is what somebody wrote on top.
  expect(said({ code: 'CSV_WRONG_COLUMNS', column: 'ELENA' })).toBe(
    'Error (code CSV_WRONG_COLUMNS)',
  )
  for (const code of ['ENOTFOUND', 'EAI_AGAIN', 'ERR_HTTP2_STREAM_CANCEL', 'ERR_INVALID_URL']) {
    expect(said({ code })).toBe(`Error (code ${code})`)
  }
  for (const code of ['marta.quiroga', 'Marta', '600123456', 'ES9121000418450200051332', 7]) {
    expect(said({ code })).toBe('Error')
  }
})

it('leaves out what somebody has written in a query instead of giving it apart', () => {
  const query = "select 'O''Hara' from \"flow\" where phone = 600123456 and id = $1 limit 10"
  report('Algo', new DrizzleQueryError(query, [SECRET]))
  expect(said()).toContain('select … from "flow" where phone = … and id = $1 limit …')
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

it('never fails, because whoever tells that something failed would not get to do what comes next', () => {
  const odd = (own: PropertyDescriptorMap) => Object.defineProperties(new RangeError(SECRET), own)
  // Some libraries take away the stack of theirs. That is no reason not to say what they are.
  expect(describe(odd({ stack: { value: null } }))).toBe('RangeError')
  expect(describe(odd({ stack: { value: undefined }, message: { value: undefined } }))).toBe(
    'RangeError',
  )
  expect(describe(odd({ constructor: { value: undefined } }))).toContain('Error\n')
  const explode = () => {
    throw new Error(SECRET)
  }
  for (const name of ['stack', 'message', 'cause', 'code', 'constructor']) {
    expect(describe(odd({ [name]: { get: explode, enumerable: true } }))).not.toContain(SECRET)
  }
})

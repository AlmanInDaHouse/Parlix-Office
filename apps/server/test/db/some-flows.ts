/** Flows that several tests use. What they leave behind is in the notes of errand.ts. */
import { connect } from 'node:net'
import { sql } from 'drizzle-orm'
import type { OrgTx } from '../../src/db/index.ts'
import type { Flow } from '../../src/flows/index.ts'
import { note } from './errand.ts'

export const saves: Flow = {
  name: 'test.saves',
  run: async (flow, id) => {
    await flow.withOrg('save', (tx) => note(tx, id))
  },
}

/** It does not finish saving until the test lets go of the lock with its name. */
export const noteSlowly = async (tx: OrgTx, id: string, label: string) => {
  await note(tx, label)
  await tx.execute(sql`SELECT pg_advisory_xact_lock_shared(hashtext(${id}))`)
}
export const savesSlowly: Flow = {
  name: 'test.saves_slowly.v2',
  run: async (flow, id) => {
    await flow.withOrg('save', (tx) => noteSlowly(tx, id, id))
  },
}

export const waits: Flow = {
  name: 'test.waits',
  async run(flow, id) {
    await flow.withOrg('start', (tx) => note(tx, `${id} waits`))
    const woken = await flow.waitForWake(id === 'nobody comes' ? 0.2 : 3600)
    await flow.withOrg('end', (tx) => note(tx, `${id} ${woken ? 'was woken' : 'got tired'}`))
  },
}

/** Nobody is there, nobody hears that nobody is there, and it waits for an answer. */
export const deaf: Flow = {
  name: 'test.deaf',
  run: async (flow) => {
    await flow.step('dial', () => {
      connect(1, '127.0.0.1')
      return new Promise(() => {})
    })
  },
}

/** Asks outside, where they take as long as the test wants. */
const doors = new Map<string, PromiseWithResolvers<string>>()
export const doorOf = (id: string) => {
  const door = doors.get(id) ?? Promise.withResolvers<string>()
  doors.set(id, door)
  return door
}
export const asked: string[] = []
export const timesAsked = (id: string) => asked.filter((other) => other === id).length
export const asks: Flow = {
  name: 'test.asks',
  async run(flow, id) {
    const answer = await flow.step('outside', (signal) => {
      asked.push(id)
      const left = Promise.withResolvers<never>()
      signal.addEventListener('abort', () => {
        asked.push(`${id}, left there`)
        left.reject(signal.reason)
      })
      return Promise.race([doorOf(id).promise, left.promise])
    })
    await flow.withOrg('saved', (tx) => noteSlowly(tx, id, `${id} got ${answer}`))
    await flow.waitForWake(3600)
    await flow.withOrg('end', (tx) => note(tx, `${id} was woken`))
  },
}

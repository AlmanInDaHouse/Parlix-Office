import { describe, expect, it, vi } from 'vitest'
import type { Database } from '../../src/db/index.ts'
import { createEventHub } from '../../src/events/index.ts'

type Handlers = Parameters<Database['listen']>[1]

async function hubWithFakeDatabase() {
  let handlers: Handlers | undefined
  const stop = vi.fn(async () => {})
  const hub = await createEventHub({
    listen: async (_channel: string, given: Handlers) => {
      handlers = given
      return stop
    },
  } as unknown as Database)
  if (!handlers) throw new Error('El centro de eventos no ha empezado a escuchar')
  return { hub, stop, ...handlers }
}

describe('createEventHub', () => {
  it('wakes every stream after reconnecting, because notices may have been lost', async () => {
    const { hub, onReconnect } = await hubWithFakeDatabase()
    const waiting = [hub.subscribe('a').next(1000), hub.subscribe('b').next(1000)]
    onReconnect()
    expect(await Promise.all(waiting)).toEqual(['maybe-new', 'maybe-new'])
  })

  it('joins many notices into one: the stream reads the table anyway', async () => {
    const { hub, onNotice } = await hubWithFakeDatabase()
    const stream = hub.subscribe('a')
    for (let seq = 1; seq <= 5; seq++) onNotice({ orgId: 'a', seq })
    expect(await stream.next(1000)).toBe('maybe-new')
    expect(await stream.next(10)).toBe('timeout')
  })

  it('frees a stream that was waiting when it closes', async () => {
    const { hub } = await hubWithFakeDatabase()
    const stream = hub.subscribe('a')
    const waiting = stream.next(60_000)
    stream.close()
    expect(await waiting).toBe('maybe-new')
  })
})

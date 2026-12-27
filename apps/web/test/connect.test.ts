import type { OfficeSnapshot } from '@office/contracts/api'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { connectLive } from '../src/live/connect.ts'
import { useLive } from '../src/live/store.ts'

const snapshot: OfficeSnapshot = {
  seq: 7,
  at: '2026-12-27T09:00:00Z',
  departments: [],
  agents: [],
  people: [],
  devices: [],
}
const refuse = (status: number, code: string) => () =>
  Response.json({ error: { code, message: 'x' } }, { status })

/** The part of the browser that keeps the stream open. */
class FakeStream {
  static readonly CLOSED = 2
  static opened: FakeStream[] = []
  readyState = 1
  onopen?: () => void
  onerror?: () => void
  constructor() {
    FakeStream.opened.push(this)
  }
  addEventListener() {}
  close() {}
  drop() {
    this.readyState = FakeStream.CLOSED
    this.onerror?.()
  }
}

let answer: () => Response
let asked = 0
let stop = () => {}

beforeEach(() => {
  vi.useFakeTimers()
  asked = 0
  FakeStream.opened = []
  useLive.setState({ connection: 'connecting', snapshot: null, recent: [] })
  vi.stubGlobal('EventSource', FakeStream)
  vi.stubGlobal('fetch', async () => {
    asked++
    return answer()
  })
})
afterEach(() => {
  stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const minutes = (n: number) => vi.advanceTimersByTimeAsync(n * 60_000)

describe('staying connected', () => {
  it('does not insist when nobody has signed in, and does not call it a bad connection', async () => {
    answer = refuse(401, 'unauthenticated')
    stop = connectLive()
    await minutes(2)
    expect(asked).toBe(1)
    expect(useLive.getState().connection).toBe('closed')
  })

  it('empties the office when the access is taken away while looking at it', async () => {
    answer = () => Response.json(snapshot)
    stop = connectLive()
    await minutes(0)
    expect(useLive.getState().snapshot).toEqual(snapshot)

    answer = refuse(403, 'forbidden')
    FakeStream.opened[0]?.drop()
    await minutes(2)
    expect(asked).toBe(2)
    expect(useLive.getState()).toMatchObject({ connection: 'closed', snapshot: null, recent: [] })
  })

  it('keeps trying when it is the server that fails, with the last office still there', async () => {
    answer = () => Response.json(snapshot)
    stop = connectLive()
    await minutes(0)
    answer = refuse(500, 'internal')
    FakeStream.opened[0]?.drop()
    await minutes(1)
    expect(asked).toBeGreaterThan(10)
    expect(useLive.getState()).toMatchObject({ connection: 'reconnecting', snapshot })

    answer = () => Response.json(snapshot)
    await minutes(1)
    expect(FakeStream.opened).toHaveLength(2)
  })
})

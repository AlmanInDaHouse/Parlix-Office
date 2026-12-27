import type { OfficeSnapshot } from '@office/contracts/api'
import { focusManager } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { workIn } from '../src/api/company.ts'
import { connectLive, reloadOffice } from '../src/live/connect.ts'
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
  closed = false
  onopen?: () => void
  onerror?: () => void
  readonly url: string
  constructor(url: string) {
    this.url = url
    FakeStream.opened.push(this)
  }
  addEventListener() {}
  close() {
    this.closed = true
  }
  drop() {
    this.readyState = FakeStream.CLOSED
    this.onerror?.()
  }
}

const fresh = { event: vi.fn(), everything: vi.fn() }
let answer: () => Response
let asked = 0
let stop = () => {}

beforeEach(() => {
  vi.useFakeTimers()
  asked = 0
  FakeStream.opened = []
  fresh.event.mockClear()
  fresh.everything.mockClear()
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

  it('goes on from the snapshot, and says in the address of which company', async () => {
    workIn('o-1')
    answer = () => Response.json(snapshot)
    stop = connectLive()
    await minutes(0)
    const urls = FakeStream.opened.map(({ url }) => url)
    expect(urls).toEqual(['/api/events/stream?after=7&organization=o-1'])
  })

  it('empties the office when the access is taken away while looking at it', async () => {
    answer = () => Response.json(snapshot)
    stop = connectLive()
    await minutes(0)
    expect(useLive.getState().snapshot).toEqual(snapshot)

    answer = refuse(403, 'not_member')
    FakeStream.opened[0]?.drop()
    await minutes(2)
    expect(asked).toBe(2)
    expect(useLive.getState()).toMatchObject({ connection: 'closed', snapshot: null, recent: [] })
  })

  it('keeps trying when it is the server that fails, with the last office still there', async () => {
    answer = () => Response.json(snapshot)
    stop = connectLive(fresh)
    await minutes(0)
    answer = refuse(500, 'internal')
    FakeStream.opened[0]?.drop()
    await minutes(1)
    expect(asked).toBeGreaterThan(10)
    expect(useLive.getState()).toMatchObject({ connection: 'reconnecting', snapshot })

    // Nobody knows what happened in between, so the rest of the screen has to ask again too.
    expect(fresh.everything).not.toHaveBeenCalled()
    answer = () => Response.json(snapshot)
    await minutes(1)
    expect(FakeStream.opened).toHaveLength(2)
    expect(fresh.everything).toHaveBeenCalledOnce()
  })
})

describe('changes in what the office has, which are not events', () => {
  it('are asked for without a blink: same connection on screen, and one stream at a time', async () => {
    answer = () => Response.json(snapshot)
    stop = connectLive(fresh)
    await minutes(0)
    FakeStream.opened[0]?.onopen?.()
    const seen: string[] = []
    const unsubscribe = useLive.subscribe(({ connection }) => seen.push(connection))

    answer = () => Response.json({ ...snapshot, seq: 9 })
    reloadOffice()
    await minutes(1)
    unsubscribe()
    expect(useLive.getState().snapshot?.seq).toBe(9)
    expect(new Set(seen)).toEqual(new Set(['live']))
    expect(FakeStream.opened.map(({ closed }) => closed)).toEqual([true, false])
    expect(fresh.everything).not.toHaveBeenCalled()
  })

  it('are noticed on coming back to the window', async () => {
    answer = () => Response.json(snapshot)
    stop = connectLive(fresh)
    await minutes(5)
    expect(asked).toBe(1)
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    await minutes(0)
    expect(asked).toBe(2)
    // Going back and forth is not a reason to ask every time.
    focusManager.setFocused(false)
    focusManager.setFocused(true)
    await minutes(0)
    expect(asked).toBe(2)
  })
})

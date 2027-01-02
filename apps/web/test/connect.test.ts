import type { OfficeEvent } from '@office/contracts'
import type { AgentLive, OfficeSnapshot } from '@office/contracts/api'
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
  #listener = (_message: { data: string }) => {}
  constructor(url: string) {
    this.url = url
    FakeStream.opened.push(this)
  }
  addEventListener(_name: string, listener: (message: { data: string }) => void) {
    this.#listener = listener
  }
  send(event: OfficeEvent) {
    this.#listener({ data: JSON.stringify(event) })
  }
  close() {
    this.closed = true
  }
  drop() {
    this.readyState = FakeStream.CLOSED
    this.onerror?.()
  }
}

const fresh = { event: vi.fn(), everything: vi.fn() }
let answer: () => Response | Promise<Response>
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
/** The office is there, and what comes from here on is what is being looked at. */
async function opened() {
  stop = connectLive(fresh)
  await minutes(0)
  fresh.everything.mockClear()
}

const agentId = '0a000001-0000-4000-8000-000000000003'
const agent: AgentLive = {
  agentId,
  name: 'Agente de marketing',
  departmentId: null,
  orchestrator: false,
  color: '#aa5533',
  state: 'idle',
  place: { kind: 'desk' },
  slow: false,
  halted: false,
  detail: null,
  taskId: null,
  deadlineAt: null,
  since: '2026-12-27T09:00:00Z',
}
const stuckAt = (seq: number): OfficeEvent => ({
  schema: 'office-event/1',
  seq,
  at: '2026-12-27T09:01:00Z',
  type: 'agent.state',
  actor: { type: 'agent', id: agentId, label: agent.name },
  target: { type: 'agent', id: agentId },
  taskId: null,
  data: {
    state: 'stuck',
    previous: 'idle',
    place: { kind: 'desk' },
    slow: false,
    halted: false,
    detail: null,
    deadlineAt: null,
  },
})
const stateOnScreen = () => useLive.getState().snapshot?.agents[0]?.state

describe('staying connected', () => {
  it('does not insist when nobody has signed in, and does not call it a bad connection', async () => {
    answer = refuse(401, 'unauthenticated')
    stop = connectLive()
    await minutes(2)
    expect(asked).toBe(1)
    expect(useLive.getState().connection).toBe('closed')
  })

  it('tells the lists also the first time: what the first office brings inside never comes as an event', async () => {
    answer = () => Response.json(snapshot)
    stop = connectLive(fresh)
    await minutes(0)
    expect(fresh.everything).toHaveBeenCalledOnce()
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
    await opened()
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

describe('what arrives through the channel', () => {
  beforeEach(async () => {
    answer = () => Response.json({ ...snapshot, agents: [agent] })
    await opened()
  })

  it('moves the office, and is passed on so that the lists find out', async () => {
    FakeStream.opened[0]?.send(stuckAt(8))
    expect(stateOnScreen()).toBe('stuck')
    expect(fresh.event.mock.calls).toEqual([[stuckAt(8)]])
  })

  it('is not trusted when something is missing before it: the office is asked for again', async () => {
    answer = () => Response.json({ ...snapshot, seq: 9, agents: [{ ...agent, state: 'working' }] })
    FakeStream.opened[0]?.send(stuckAt(9))
    expect(stateOnScreen()).toBe('idle')
    await minutes(1)
    expect([asked, stateOnScreen()]).toEqual([2, 'working'])
    expect(fresh.everything).toHaveBeenCalledOnce()
  })
})

describe('an office that takes its time to arrive', () => {
  const after = (ms: number, seq: number) =>
    new Promise<Response>((resolve) => {
      setTimeout(() => resolve(Response.json({ ...snapshot, seq })), ms)
    })
  const connection = () => useLive.getState().connection
  const seconds = (n: number) => vi.advanceTimersByTimeAsync(n * 1000)

  it('is said, because nothing arrives meanwhile, but not for a moment', async () => {
    answer = () => after(3000, 7)
    stop = connectLive(fresh)
    await seconds(2)
    expect(connection(), 'la primera vez se está conectando, no reconectando').toBe('connecting')
    await seconds(2)
    FakeStream.opened[0]?.onopen?.()
    expect(connection()).toBe('live')

    reloadOffice()
    await seconds(0.9)
    expect(connection()).toBe('live')
    await seconds(0.2)
    expect(connection()).toBe('reconnecting')
    await seconds(3)
    FakeStream.opened[1]?.onopen?.()
    await minutes(1)
    expect(connection()).toBe('live')
  })

  it('does not take the place of a newer one that was asked for later', async () => {
    answer = () => after(3000, 7)
    stop = connectLive(fresh)
    answer = () => after(100, 9)
    reloadOffice()
    await minutes(1)
    expect(useLive.getState().snapshot?.seq).toBe(9)
    expect(FakeStream.opened.map(({ url }) => url)).toEqual([expect.stringContaining('after=9')])
  })

  it('opens nothing if the page has gone meanwhile', async () => {
    answer = () => after(3000, 7)
    stop = connectLive(fresh)
    stop()
    await minutes(1)
    expect([FakeStream.opened, useLive.getState().snapshot]).toEqual([[], null])
  })
})

describe('changes in what the office has, which are not events', () => {
  it('are asked for without a blink: same connection on screen, and one stream at a time', async () => {
    answer = () => Response.json(snapshot)
    await opened()
    FakeStream.opened[0]?.onopen?.()
    const seen: string[] = []
    const unsubscribe = useLive.subscribe(({ connection }) => seen.push(connection))

    reloadOffice()
    // Nothing may arrive while the office is on its way, or it would go back in time with it.
    expect(FakeStream.opened.map(({ closed }) => closed)).toEqual([true])
    await minutes(0)
    FakeStream.opened[1]?.onopen?.()
    await minutes(1)
    unsubscribe()
    expect(new Set(seen)).toEqual(new Set(['live']))
    expect(FakeStream.opened.map(({ closed }) => closed)).toEqual([true, false])
    expect(fresh.everything).not.toHaveBeenCalled()
  })

  it.each([
    ['events that nobody has seen arrive', 9],
    ['another story, when the data has been made again', 2],
  ])('may bring along %s, and the lists have to know', async (_what, seq) => {
    answer = () => Response.json(snapshot)
    await opened()
    answer = () => Response.json({ ...snapshot, seq })
    reloadOffice()
    await minutes(0)
    expect(useLive.getState().snapshot?.seq).toBe(seq)
    expect(fresh.everything).toHaveBeenCalledOnce()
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

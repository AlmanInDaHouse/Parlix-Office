import type { OfficeEvent, OfficeEventType } from '@office/contracts'
import type { EndpointName } from '@office/contracts/api'
import { MutationObserver, onlineManager, QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiCallError, call, mayPass } from '../src/api/client.ts'
import { createQueryClient, read, sessionQuery, write } from '../src/api/queries.ts'
import { EVENT_TOPICS, TOPICS } from '../src/api/topics.ts'
import { reloadOffice } from '../src/live/connect.ts'
import { keepFresh } from '../src/live/freshness.ts'

vi.mock('../src/live/connect.ts', () => ({ reloadOffice: vi.fn() }))

const id = '0a000001-0000-4000-8000-000000000001'
const answers: Record<string, unknown> = {
  '/api/tasks': { tasks: [], nextCursor: null },
  '/api/mail/threads': { threads: [], nextCursor: null },
  '/api/outbox': { mails: [], nextCursor: null },
  '/api/waiting': { items: [] },
  '/api/departments': { departments: [] },
  '/api/people': { people: [] },
  '/api/tools': { tools: [] },
}
let asked: string[]
let queries: QueryClient

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(reloadOffice).mockClear()
  asked = []
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const [path = ''] = url.split('?')
    asked.push(`${init?.method ?? 'GET'} ${path}`)
    return Response.json(answers[path] ?? { ok: true })
  })
})
afterEach(() => {
  queries.clear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** Keeps these on screen, and forgets what it took to get there. */
async function onScreen(...reads: { queryKey: readonly unknown[] }[]) {
  for (const options of reads) new QueryObserver(queries, options).subscribe(() => {})
  await vi.advanceTimersByTimeAsync(1)
  asked = []
}
const event = (seq: number, type: 'task.created' | 'mail.received' | 'mail.changed') =>
  ({ seq, type }) as OfficeEvent

describe('what an event leaves out of date', () => {
  it('is asked again, and nothing else is', async () => {
    await onScreen(read('listTasks', { query: {} }), read('listMailThreads', { query: {} }))
    keepFresh(queries).event(event(1, 'task.created'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(asked).toEqual(['GET /api/tasks'])
  })

  it('is, when a mail could not leave, who waits for somebody and what has not left', async () => {
    await onScreen(
      read('listWaiting'),
      read('listOutgoing', { query: {} }),
      read('listTasks', { query: {} }),
    )
    keepFresh(queries).event(event(1, 'mail.changed'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(asked.sort()).toEqual(['GET /api/outbox', 'GET /api/waiting'])
  })

  it('is asked once, however many events arrive together', async () => {
    await onScreen(read('listTasks', { query: {} }), read('listMailThreads', { query: {} }))
    const fresh = keepFresh(queries)
    for (let seq = 1; seq <= 30; seq++) fresh.event(event(seq, 'task.created'))
    fresh.event(event(31, 'mail.received'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(asked.sort()).toEqual(['GET /api/mail/threads', 'GET /api/tasks'])
  })

  it('is everything that can change after losing the connection', async () => {
    await onScreen(read('listTasks', { query: {} }), read('listDepartments'), read('listTools'))
    keepFresh(queries).everything()
    await vi.advanceTimersByTimeAsync(1000)
    expect(asked.sort()).toEqual(['GET /api/departments', 'GET /api/tasks'])
  })
})

describe('what each event is news for', () => {
  it.each<[OfficeEventType, string, EndpointName[]]>([
    ['agent.state', 'an agent that gets stuck waits for somebody', ['listWaiting', 'listTasks']],
    ['task.created', 'there is one more', ['listTasks']],
    [
      'task.step',
      'it moves on, and costs',
      ['getTask', 'listWaiting', 'listMailThreads', 'getUsage'],
    ],
    [
      'approval.requested',
      'somebody has to look',
      ['listWaiting', 'listApprovals', 'listTasks', 'listMailThreads'],
    ],
    [
      'approval.resolved',
      'nobody has to look any more, and it goes out',
      ['listWaiting', 'listApprovals', 'getMailThread', 'listOutgoing'],
    ],
    [
      'handoff.requested',
      'it is up to a person',
      ['listWaiting', 'listHandoffs', 'getTask', 'listMailThreads'],
    ],
    [
      'handoff.resolved',
      'that person has answered',
      ['listWaiting', 'listHandoffs', 'getTask', 'listMailThreads'],
    ],
    ['mail.received', 'a client writes', ['listMailThreads', 'getMailThread']],
    ['mail.sent', 'it has left', ['getMailThread', 'listOutgoing']],
    [
      'mail.changed',
      'one that could not leave waits for somebody, or not any more',
      ['listWaiting', 'listOutgoing', 'listMailThreads', 'getMailThread'],
    ],
    [
      'budget.stopped',
      'somebody has to decide whether to go on',
      ['listWaiting', 'listTasks', 'getUsage'],
    ],
  ])('%s: %s', (type, _why, lists) => {
    const outdated = (name: EndpointName) =>
      TOPICS[name].some((topic) => EVENT_TOPICS[type].includes(topic))
    expect(lists.filter((name) => !outdated(name))).toEqual([])
  })
})

describe('a list that is still on its way when something happens', () => {
  /** A server that takes its time and answers with how things were when it was asked. */
  function slowServer(delay: number) {
    let tasks = 0
    vi.stubGlobal('fetch', async () => {
      const seen = { tasks: [], nextCursor: String(tasks) }
      await new Promise((resolve) => setTimeout(resolve, delay))
      return Response.json(seen)
    })
    return { happens: () => void tasks++ }
  }
  const shown = () =>
    queries.getQueryData(read('listTasks', { query: {} }).queryKey) as { nextCursor: string }

  it('is asked for again, because it may be from before', async () => {
    const server = slowServer(400)
    new QueryObserver(queries, read('listTasks', { query: {} })).subscribe(() => {})
    await vi.advanceTimersByTimeAsync(100)
    server.happens()
    keepFresh(queries).event(event(1, 'task.created'))
    await vi.advanceTimersByTimeAsync(2000)
    expect(shown().nextCursor).toBe('1')
  })

  it('still arrives when there is always something happening', async () => {
    const server = slowServer(400)
    const seen = new Set<string>()
    new QueryObserver(queries, read('listTasks', { query: {} })).subscribe(({ data }) => {
      if (data?.nextCursor) seen.add(data.nextCursor)
    })
    const fresh = keepFresh(queries)
    for (let seq = 1; seq <= 40; seq++) {
      server.happens()
      fresh.event(event(seq, 'task.created'))
      await vi.advanceTimersByTimeAsync(150)
    }
    expect(seen.size, 'en seis segundos').toBeGreaterThan(8)
    await vi.advanceTimersByTimeAsync(2000)
    expect(shown().nextCursor).toBe('40')
  })

  it('is asked for again when it is opened, if it was closed before it arrived', async () => {
    const server = slowServer(400)
    queries.setDefaultOptions({ queries: { staleTime: 30_000, retry: false } })
    const look = () =>
      new QueryObserver(queries, read('listTasks', { query: {} })).subscribe(() => {})
    const close = look()
    await vi.advanceTimersByTimeAsync(100)
    server.happens()
    keepFresh(queries).event(event(1, 'task.created'))
    close()
    await vi.advanceTimersByTimeAsync(5000)
    look()
    await vi.advanceTimersByTimeAsync(1000)
    expect(shown().nextCursor).toBe('1')
  })
})

describe('what a person changes', () => {
  it('is asked again before saying it is done, and the office is drawn with it', async () => {
    await onScreen(read('listDepartments'), read('listPeople'), read('listTasks', { query: {} }))
    const done = new MutationObserver(queries, write('deletePerson')).mutate({
      params: { personId: id },
    })
    await vi.advanceTimersByTimeAsync(1)
    await done
    expect(asked.sort()).toEqual([
      `DELETE /api/people/${id}`,
      'GET /api/departments',
      'GET /api/people',
    ])
    expect(reloadOffice).toHaveBeenCalledOnce()
  })
})

describe('the line that every change leaves in the audit log', () => {
  it('shows up in the log that is on screen', async () => {
    await onScreen(read('listAudit', { query: {} }), read('listTools'))
    const params = { documentId: id }
    await new MutationObserver(queries, write('deleteDocument')).mutate({ params })
    await vi.advanceTimersByTimeAsync(1)
    expect(asked).toEqual([`DELETE /api/documents/${id}`, 'GET /api/audit'])
  })
})

describe('without a server, or without a network', () => {
  it('nobody has to reload the page when the server comes back', async () => {
    const client = createQueryClient()
    const working = globalThis.fetch
    let isUp = false
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (!isUp) throw new TypeError('Failed to fetch')
      return working(url, init)
    })
    answers['/api/session'] = {
      user: { id, name: 'Marta', email: 'marta@brisanorte.example' },
      organization: null,
      organizations: [],
      role: null,
      personId: null,
      grants: [],
      models: 'simulated',
    }
    const session = new QueryObserver(client, sessionQuery())
    session.subscribe(() => {})
    for (let second = 0; second < 40; second++) {
      await vi.advanceTimersByTimeAsync(1000)
      // What the page says, and it does not blink between one try and the next.
      expect(session.getCurrentResult().failureReason?.code).toBe('offline')
    }
    isUp = true
    await vi.advanceTimersByTimeAsync(2000)
    expect(session.getCurrentResult().data?.user.name).toBe('Marta')
    asked = []
    await vi.advanceTimersByTimeAsync(60_000)
    expect(asked, 'y cuando ya lo sabe, deja de preguntar').toEqual([])
    client.clear()
  })

  it('does not insist when the answer is no', async () => {
    const client = createQueryClient()
    const refused = vi.fn(async () =>
      Response.json({ error: { code: 'unauthenticated', message: 'x' } }, { status: 401 }),
    )
    vi.stubGlobal('fetch', refused)
    new QueryObserver(client, sessionQuery()).subscribe(() => {})
    await vi.advanceTimersByTimeAsync(60_000)
    expect(refused).toHaveBeenCalledOnce()
    client.clear()
  })

  it('works without wifi, because the server may be on this very computer', async () => {
    const client = createQueryClient()
    onlineManager.setOnline(false)
    try {
      new QueryObserver(client, read('listDepartments')).subscribe(() => {})
      void new MutationObserver(client, write('signOut')).mutate(undefined).catch(() => {})
      await vi.advanceTimersByTimeAsync(1)
      expect(asked.sort()).toEqual(['GET /api/departments', 'POST /api/auth/sign-out'])
    } finally {
      onlineManager.setOnline(true)
      client.clear()
    }
  })
})

describe('what a person tries to change and cannot', () => {
  const refuse = (path: string, status: number, code: string) => {
    const other = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const answer = await other(url, init)
      const isIt = init?.method !== 'GET' && url === path
      return isIt ? Response.json({ error: { code, message: 'x' } }, { status }) : answer
    })
  }
  const input = { body: { plan: {} as never, baseVersion: 3, note: null } }

  it.each([
    [409, 'conflict', 'GET /api/office/plan'],
    [404, 'not_found', 'GET /api/office/plan'],
    [401, 'unauthenticated', 'GET /api/session'],
    [403, 'not_member', 'GET /api/session'],
    [403, 'forbidden', 'GET /api/session'],
  ])('%i %s: the screen was out of date, and asks again', async (status, code, again) => {
    await onScreen(read('getPlan'), read('getSession'), read('listDepartments'))
    refuse('/api/office/plan', status, code)
    const failure = new MutationObserver(queries, write('savePlan')).mutate(input)
    await expect(failure).rejects.toMatchObject({ code })
    await vi.advanceTimersByTimeAsync(1)
    expect(asked).toEqual(['PUT /api/office/plan', again])
  })

  it('is only tried again when it is the connection or the server that fails', () => {
    const codes = ['offline', 'internal', 'not_found', 'forbidden', 'rate_limited'] as const
    expect(codes.filter((code) => mayPass(new ApiCallError(code, 'x')))).toEqual([
      'offline',
      'internal',
    ])
  })
})

describe('an answer that does not follow the contract', () => {
  it('is an error a person can read', async () => {
    answers['/api/departments'] = { departments: [{ nombre: 'Ventas' }] }
    const failure = await call('listDepartments').catch((error: unknown) => error)
    answers['/api/departments'] = { departments: [] }
    expect(failure).toBeInstanceOf(ApiCallError)
    expect((failure as Error).message).toMatch(/^El servidor .+\.$/)
    expect((failure as Error).message).not.toContain('departments')
  })
})

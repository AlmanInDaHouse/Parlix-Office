import type { OfficeEvent } from '@office/contracts'
import { MutationObserver, QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiCallError, call } from '../src/api/client.ts'
import { read, write } from '../src/api/queries.ts'
import { reloadOffice } from '../src/live/connect.ts'
import { keepFresh } from '../src/live/freshness.ts'
import { useLive } from '../src/live/store.ts'

vi.mock('../src/live/connect.ts', () => ({ reloadOffice: vi.fn() }))

const id = '0a000001-0000-4000-8000-000000000001'
const answers: Record<string, unknown> = {
  '/api/tasks': { tasks: [], nextCursor: null },
  '/api/mail/threads': { threads: [], nextCursor: null },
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
const event = (seq: number, type: 'task.created' | 'mail.received') =>
  ({ seq, type }) as OfficeEvent

describe('what an event leaves out of date', () => {
  it('is asked again, and nothing else is', async () => {
    await onScreen(read('listTasks', { query: {} }), read('listMailThreads', { query: {} }))
    keepFresh(queries).event(event(1, 'task.created'))
    await vi.advanceTimersByTimeAsync(1000)
    expect(asked).toEqual(['GET /api/tasks'])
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

  it('leaves nothing of one company on screen when moving to another', async () => {
    useLive.setState({ snapshot: {} as never, recent: [event(1, 'task.created')] })
    await onScreen(read('listDepartments'))
    answers['/api/session/organization'] = {
      user: { id, name: 'Marta', email: 'marta@brisanorte.example' },
      organization: null,
      organizations: [],
      role: null,
      personId: null,
      grants: [],
      models: 'simulated',
    }
    const done = new MutationObserver(queries, write('switchOrganization')).mutate({
      body: { organizationId: id },
    })
    await vi.advanceTimersByTimeAsync(1)
    await done
    expect(useLive.getState()).toMatchObject({ snapshot: null, recent: [] })
    expect(asked).toEqual(['PUT /api/session/organization', 'GET /api/departments'])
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

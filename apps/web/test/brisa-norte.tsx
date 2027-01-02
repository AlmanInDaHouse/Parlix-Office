import { sinceOf } from '@office/contracts'
import type { AgentLive, OfficeSnapshot, Session } from '@office/contracts/api'
import { brisaNorte } from '@office/testkit'
import { type QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { act, render } from '@testing-library/react'
import { vi } from 'vitest'
import { createQueryClient, markChanged } from '../src/api/queries.ts'
import type { Topic } from '../src/api/topics.ts'
import { useLive } from '../src/live/store.ts'
import { router } from '../src/router.tsx'

/** Brisa Norte as the server tells it, and the whole app looking at it from any address. */
const { id, name, slug, departments, agents, people, plan } = brisaNorte
const AT = '2026-12-27T09:00:00Z'

export const session: Session = {
  user: { id: 'u-1', name: 'Marta Quiroga', email: 'marta@brisanorte.example' },
  organization: { id, name, slug },
  organizations: [{ id, name, slug }],
  role: 'owner',
  personId: null,
  grants: [{ permission: 'office.edit', departmentIds: null }],
  models: 'simulated',
}
export const snapshot: OfficeSnapshot = {
  seq: 1,
  at: AT,
  departments: departments.map(({ id, name, color }) => ({ departmentId: id, name, color })),
  agents: agents.map(({ id, name, color, departmentId, orchestrator }) => ({
    agentId: id,
    name,
    color,
    departmentId,
    orchestrator,
    state: 'idle',
    place: { kind: 'desk' },
    slow: false,
    halted: false,
    detail: null,
    taskId: null,
    deadlineAt: null,
    since: AT,
  })),
  people: people.map(({ id, name, jobTitle, departmentId, avatar }) => ({
    personId: id,
    name,
    jobTitle,
    departmentId,
    avatar,
  })),
  devices: [],
}
export { plan }

/** The one whose name has this in it. A test that names nobody is broken, and says so. */
export function who(text: string) {
  const { agentId, personId } = {
    agentId: snapshot.agents.find(({ name }) => name.includes(text))?.agentId,
    personId: snapshot.people.find(({ name }) => name.includes(text))?.personId,
  }
  const found = agentId ?? personId
  if (!found) throw new Error(`En Brisa Norte no hay nadie que se llame «${text}»`)
  return found
}
/** The office with some agents changed. */
export const withAgents = (changes: Record<string, Partial<AgentLive>>): OfficeSnapshot => ({
  ...snapshot,
  agents: snapshot.agents.map((agent) => {
    const change = Object.entries(changes).find(([text]) => agent.name.includes(text))
    const now = { ...agent, ...change?.[1] }
    return { ...now, since: sinceOf(now.state, now.since) }
  }),
})
/** As when an event arrives. */
export const happens = (office: OfficeSnapshot) => act(() => useLive.setState({ snapshot: office }))

class QuietStream {
  static readonly CLOSED = 2
  readonly readyState = 1
  onopen?: () => void
  constructor() {
    queueMicrotask(() => this.onopen?.())
  }
  addEventListener() {}
  close() {}
}

type Answer = (request: RequestInit | undefined, url: string) => Response | Promise<Response>
/**
 * Everything that the server is asked for. Give `answers` to have it say something else, by its path, and
 * with what it does before it when it changes something: `POST /api/tasks`.
 */
export function serve(office: OfficeSnapshot = snapshot, answers: Record<string, Answer> = {}) {
  const usual: Record<string, Answer> = {
    '/api/session': () => Response.json(session),
    '/api/office/snapshot': () => Response.json(office),
    '/api/office/plan': () =>
      Response.json({
        current: {
          info: {
            version: 1,
            savedAt: AT,
            savedBy: { type: 'system', id: null, label: 'Parlix' },
            note: null,
          },
          plan,
        },
      }),
    // What is around every page asks for these two.
    '/api/waiting': () => Response.json({ items: [] }),
    '/api/halts': () => Response.json({ halts: [] }),
  }
  vi.stubGlobal('EventSource', QuietStream)
  vi.stubGlobal('scrollTo', () => {})
  vi.stubGlobal('fetch', async (url: string, request?: RequestInit) => {
    const { method = 'GET' } = request ?? {}
    const [path = ''] = url.split('?')
    const name = method === 'GET' ? path : `${method} ${path}`
    const answer = answers[name] ?? usual[name]
    if (!answer) throw new TypeError(`Sin respuesta para ${name}`)
    return answer(request, url)
  })
  useLive.setState({ connection: 'connecting', snapshot: null, recent: [] })
}

let queries: QueryClient
/** As when an event says that something has changed. */
export const changed = (...topics: Topic[]) => markChanged(queries, topics)

/** What is known of something from now on, without asking for it: for what the contract of today does not let through. */
export const isTold = (name: string, input: object, answer: object) =>
  act(async () => void queries.setQueryData([name, input], answer))

/** Opens the app in an address. What comes back is where it is and where it has been. */
export function open(path: string) {
  const history = createMemoryHistory({ initialEntries: [path] })
  const { routeTree, options } = router
  queries = createQueryClient()
  render(
    <QueryClientProvider client={queries}>
      <RouterProvider router={createRouter({ ...options, routeTree, history })} />
    </QueryClientProvider>,
  )
  return history
}

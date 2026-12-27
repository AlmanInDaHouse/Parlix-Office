// @vitest-environment jsdom
import type { Permission, Session } from '@office/contracts/api'
import { brisaNorte } from '@office/testkit'
import { QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRouter, RouterProvider } from '@tanstack/react-router'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createQueryClient } from '../../src/api/queries.ts'
import { useLive } from '../../src/live/store.ts'
import { router } from '../../src/router.tsx'

const { id, name, slug, departments } = brisaNorte
const allows = (permission: Permission, departmentIds: string[] | null = null) => ({
  permission,
  departmentIds,
})
const session: Session = {
  user: { id: 'u-1', name: 'Marta Quiroga', email: 'marta@brisanorte.example' },
  organization: { id, name, slug },
  organizations: [{ id, name, slug }],
  role: 'owner',
  personId: null,
  grants: [allows('office.edit')],
  models: 'simulated',
}
const refusal = (status: number, code: string) => () =>
  Response.json({ error: { code, message: 'No.' } }, { status })

let answerSession: () => Response
/** The server, with nothing in it but who is looking. */
const server = async (url: string) => {
  if (url === '/api/session') return answerSession()
  if (url === '/api/office/plan') return Response.json({ current: null })
  if (url === '/api/office/snapshot') {
    const at = '2026-12-27T09:00:00Z'
    return Response.json({ seq: 1, at, departments: [], agents: [], people: [], devices: [] })
  }
  throw new TypeError(`Sin respuesta para ${url}`)
}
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

function open(path: string, who: Partial<Session> = {}) {
  answerSession = () => Response.json({ ...session, ...who })
  return visit(path)
}
function visit(path: string) {
  const history = createMemoryHistory({ initialEntries: [path] })
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <RouterProvider router={createRouter({ routeTree: router.routeTree, history })} />
    </QueryClientProvider>,
  )
}
const places = async () =>
  within(await screen.findByRole('navigation', { name: 'Principal' }))
    .getAllByRole('link')
    .map((link) => link.textContent)

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(server))
  vi.stubGlobal('EventSource', QuietStream)
  vi.stubGlobal('scrollTo', () => {})
  useLive.setState({ connection: 'connecting', snapshot: null, recent: [] })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('what is around every page', () => {
  it('says whose office it is, where one is and who is looking', async () => {
    open('/lista')
    expect(await places()).toEqual(['Oficina', 'Lista', 'Organigrama', 'Editar planta'])
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe('Lista')
    expect(screen.getByRole('link', { current: 'page' }).textContent).toBe('Lista')
    const account = screen.getByRole('button', { name: 'Cuenta de Marta Quiroga' })
    // What is seen is part of what is heard: whoever tells the computer what to press reads it.
    expect(account.textContent).toBe('Marta Quiroga')
    expect(document.title).toBe('Lista · Brisa Norte')
  })

  it('in the office, tells whose it is also to whoever cannot see the name above', async () => {
    open('/')
    const title = await screen.findByRole('heading', { level: 1 })
    expect(title.textContent).toBe('Oficina de Brisa Norte')
    expect(document.title).toBe('Oficina · Brisa Norte')
  })

  it('in the office, says that the agents are on their way until it knows who there is', async () => {
    vi.stubGlobal('fetch', (url: string) =>
      url === '/api/office/snapshot' ? new Promise(() => {}) : server(url),
    )
    open('/')
    const panel = within(await screen.findByRole('region', { name: 'Agentes' }))
    expect(panel.getByText('Buscando a los agentes…')).toBeTruthy()
    expect(panel.queryByRole('list')).toBeNull()
  })

  it('in the office of a company without agents, says that there are none', async () => {
    open('/')
    const panel = within(await screen.findByRole('region', { name: 'Agentes' }))
    expect(await panel.findByText('Todavía no hay ningún agente.')).toBeTruthy()
    expect(panel.queryByRole('list')).toBeNull()
  })

  it('in the office of a company without a plan, says so, and who can draw it is taken there', async () => {
    open('/')
    expect(await screen.findByText('Todavía no hay planta')).toBeTruthy()
    const draw = screen.getByRole('link', { name: 'Dibujar la planta' })
    expect(draw.getAttribute('href')).toBe('/editor')
    cleanup()
    open('/', { role: 'employee', grants: [allows('agents.chat')] })
    expect(await screen.findByText('Todavía no hay planta')).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Dibujar la planta' })).toBeNull()
  })

  it('in the office, does not take a plan that has not come for one that does not exist', async () => {
    let isBroken = true
    vi.stubGlobal('fetch', (url: string) =>
      isBroken && url === '/api/office/plan' ? refusal(409, 'conflict')() : server(url),
    )
    open('/')
    expect(await screen.findByText('No se ha podido cargar')).toBeTruthy()
    expect(screen.queryByText('Todavía no hay planta')).toBeNull()
    isBroken = false
    screen.getByRole('button', { name: 'Volver a intentar' }).click()
    expect(await screen.findByText('Todavía no hay planta')).toBeTruthy()
    expect(screen.queryByText('No se ha podido cargar')).toBeNull()
  })

  it.each([
    ['/', 'Los agentes todavía no trabajan.', 3],
    ['/', 'Salir y cambiar de empresa.', 2],
    ['/lista', 'Los agentes, las personas y las salas, sin tener que usar el 3D.', 1],
    ['/organigrama', 'Cada departamento, con quien lo lleva, su gente y sus agentes.', 1],
  ])('in %s, says that it is not done yet: %s', async (path, what, phase) => {
    open(path)
    const text = await screen.findByText(what)
    expect(text.previousSibling?.textContent).toBe(`Pendiente: llega en la fase ${phase}`)
  })

  it('offers the editor to whoever leads at least one department', async () => {
    open('/lista', { grants: [allows('office.edit', [departments[0]?.id ?? ''])] })
    expect(await places()).toContain('Editar planta')
  })

  it('does not offer it to whoever cannot use it, and by its address says who can', async () => {
    open('/editor', { role: 'employee', grants: [allows('agents.chat')] })
    expect(await places()).toEqual(['Oficina', 'Lista', 'Organigrama'])
    expect(await screen.findByText('No puedes cambiar la planta')).toBeTruthy()
  })
})

it('says what happens in a single place, whatever the page', async () => {
  for (const path of ['/', '/lista', '/no-existe']) {
    open(path)
    await screen.findByRole('heading', { level: 1 })
    expect(document.querySelectorAll('[aria-live="polite"]')).toHaveLength(1)
    cleanup()
  }
})

it('takes whoever comes from a page that does not exist to the title of the office', async () => {
  open('/no-existe')
  const link = await screen.findByRole('link', { name: 'Ir a la oficina' })
  link.focus()
  link.click()
  const title = await screen.findByRole('heading', { level: 1, name: 'Oficina de Brisa Norte' })
  expect(document.activeElement).toBe(title)
})

it('keeps the workshop of the components out of what people use', async () => {
  const paths = async () => {
    vi.resetModules()
    const { router: fresh } = await import('../../src/router.tsx')
    return Object.keys(fresh.routesByPath)
  }
  expect(await paths()).toContain('/componentes')
  vi.stubEnv('DEV', false)
  expect(await paths()).not.toContain('/componentes')
})

describe('when the office cannot be shown', () => {
  const company = () => screen.queryByText('Brisa Norte')

  it.each([
    ['nobody has signed in', refusal(401, 'unauthenticated'), 'Todavía no has entrado'],
    [
      'they do not belong here any more',
      refusal(403, 'not_member'),
      'Ya no tienes acceso a esta oficina',
    ],
    [
      'they do not belong to any company',
      () => Response.json({ ...session, organization: null, organizations: [], role: null }),
      'Tu cuenta no está en ninguna empresa',
    ],
  ])('because %s, it says so and asks for nothing else', async (_why, answer, title) => {
    answerSession = answer
    visit('/lista')
    expect((await screen.findByRole('heading', { level: 1 })).textContent).toBe(title)
    expect(company()).toBeNull()
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual(['/api/session'])
  })

  it('because access was lost while looking, nothing of the company is left on screen', async () => {
    open('/lista')
    await screen.findByRole('navigation', { name: 'Principal' })
    act(() => useLive.setState({ connection: 'closed' }))
    const title = screen.getByRole('heading', { level: 1 })
    expect(title.textContent).toMatch(/Ya no tienes acceso/)
    expect(company()).toBeNull()
    // Nobody has asked for this page, so whoever does not see it has to be taken to it.
    expect(document.activeElement).toBe(title)
    const why = document.getElementById(title.getAttribute('aria-describedby') ?? '')
    expect(why?.textContent).toMatch(/alguien te ha quitado el acceso/)
  })

  it('because the server does not answer, it says so, and opens on its own when it does', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    answerSession = () => {
      throw new TypeError('Failed to fetch')
    }
    visit('/lista')
    expect(await screen.findByText(/No hay conexión con el servidor/)).toBeTruthy()
    answerSession = () => Response.json(session)
    await vi.advanceTimersByTimeAsync(2500)
    expect(await places()).toContain('Lista')
  })
})

describe('when the connection is lost', () => {
  const stale = () => screen.getByRole('main').hasAttribute('data-stale')

  it('does not say it for a cut that is over at once', async () => {
    open('/lista')
    await screen.findByRole('navigation', { name: 'Principal' })
    vi.useFakeTimers()
    act(() => useLive.setState({ connection: 'reconnecting' }))
    act(() => void vi.advanceTimersByTime(1500))
    expect(stale()).toBe(false)
    act(() => useLive.setState({ connection: 'live' }))
    act(() => void vi.advanceTimersByTime(5000))
    expect(stale()).toBe(false)
  })

  it('says since when, and marks what is on screen until it is back', async () => {
    open('/lista')
    await screen.findByRole('navigation', { name: 'Principal' })
    await vi.waitFor(() => expect(useLive.getState().snapshot).not.toBeNull())
    vi.useFakeTimers({ now: new Date(2026, 11, 27, 9, 41, 59) })
    act(() => useLive.setState({ connection: 'reconnecting' }))
    act(() => void vi.advanceTimersByTime(5000))
    // The minute it was lost, and not the one in which it is said.
    expect(screen.getByText('Sin conexión desde las 9:41.')).toBeTruthy()
    expect(screen.getByText(/Lo que ves puede haber cambiado/)).toBeTruthy()
    expect(stale()).toBe(true)
    act(() => useLive.setState({ connection: 'live' }))
    expect(screen.queryByText(/Sin conexión desde/)).toBeNull()
    expect(stale()).toBe(false)
  })
})

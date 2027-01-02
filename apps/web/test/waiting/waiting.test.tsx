// @vitest-environment jsdom

import type { Session, WaitingItem } from '@office/contracts/api'
import { STATUS } from '@office/scene/status'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { when } from '../../src/format.ts'
import { changed, happens, open, serve, who, withAgents } from '../brisa-norte.tsx'
import { as, card, detail } from '../work/tasks.ts'
import { ASKS, approval, asked, BOSS, waiting } from './items.ts'

/** What the office is asked to mark and to go to. */
const scene = vi.hoisted(() => ({ asked: [] as { selected?: unknown; focus?: unknown }[] }))
vi.mock('../../src/office3d/OfficeCanvas.tsx', () => ({
  default: (props: { selected?: unknown; focus?: unknown }) => {
    scene.asked.push(props)
    return null
  },
}))

let me: Session
let items: WaitingItem[]
beforeEach(() => {
  me = BOSS
  items = [waiting(), asked()]
  scene.asked.length = 0
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const start = (path: string, more: Parameters<typeof serve>[1] = {}, office = withAgents({})) => {
  serve(office, {
    '/api/session': () => Response.json(me),
    '/api/waiting': () => Response.json({ items }),
    '/api/approvals/a-1': () => Response.json(approval()),
    '/api/tasks': () => Response.json({ tasks: [card()], nextCursor: null }),
    '/api/tasks/t-1': () => Response.json(detail({ task: { status: 'waiting_approval' } })),
    '/api/tasks/t-2': () => Response.json(detail({ task: { id: 't-2', title: 'Plantas' } })),
    '/api/approvals': () => Response.json({ approvals: [], nextCursor: null }),
    ...more,
  })
  return open(path)
}
const button = (name: string | RegExp) => screen.findByRole('button', { name })
const look = async (name: string | RegExp = /^Te esperan?/) => {
  await userEvent.click(await button(name))
  return screen.findByRole('region', { name: 'Lo que te espera' })
}
const said = () => document.querySelector('[aria-live="polite"]')?.textContent ?? ''

describe('what waits for whoever is looking', () => {
  it.each(['/', '/lista', '/organigrama', '/tareas', '/tareas/t-2', '/aprobaciones/a-1'])(
    'is in sight in %s, with how many they are and in red',
    async (path) => {
      start(path)
      const link = await button('Te esperan 2 cosas')
      expect(link.closest('[data-mine]')).toBeTruthy()
    },
  )

  it('counts what the server says, and does not think it over', async () => {
    // By what this screen knows of her, she could decide on nothing.
    me = as([{ permission: 'work.read', departmentIds: null }], { role: 'auditor' })
    items = [waiting()]
    start('/lista')
    expect(await button('Te espera una cosa')).toBeTruthy()
  })

  it('is said without a party when there is nothing, and it is not in red', async () => {
    items = []
    start('/lista')
    const none = await button('No te espera nada')
    expect(none.closest('[data-mine]')).toBeNull()
    const panel = await look('No te espera nada')
    expect(panel.textContent).toMatch(/Cuando un agente necesite/)
    expect(panel.textContent).not.toMatch(/bien|enhorabuena|al día|!/i)
  })

  it('does not say that there is nothing when it does not know', async () => {
    start('/lista', {
      '/api/waiting': () =>
        Response.json({ error: { code: 'forbidden', message: 'Ahora no.' } }, { status: 403 }),
    })
    const unknown = await button('No se sabe si te espera algo')
    await userEvent.click(unknown)
    expect(await screen.findByText('Ahora no.')).toBeTruthy()
    expect(screen.queryByText(/No te espera nada/)).toBeNull()
  })

  it('says what each thing is, what it is about and until when there is time', async () => {
    start('/lista')
    const [permission, question] = within(await look()).getAllByRole('listitem')
    expect(permission?.textContent).toContain('Espera tu permiso')
    expect(permission?.textContent).toContain('Responder a un cliente')
    expect(permission?.textContent).toContain('Lo pide «Agente de atención».')
    expect(permission?.textContent).toContain(`Caduca ${when('2027-01-02T09:00:00Z')}.`)
    expect(question?.textContent).toContain('Espera tu respuesta')
    expect(question?.textContent).toContain('Plantas de la entrada')
    // Since when it is waiting is not here: it would be how long this person has been.
    expect(question?.textContent).not.toMatch(/\d:\d\d|desde|hace/i)
  })

  it('takes to the desk that asks, and there it can be solved', async () => {
    const history = start('/')
    await userEvent.click(
      within(await look()).getByRole('link', { name: 'Responder a un cliente' }),
    )
    expect(history.location.href).toBe('/?ver=approval:a-1')
    const panel = await screen.findByRole('region', { name: 'Responder a un cliente' })
    expect(await within(panel).findByRole('button', { name: 'Aprobar' })).toBeTruthy()
    await waitFor(() =>
      expect(scene.asked.at(-1)).toMatchObject({
        selected: { type: 'agent', id: ASKS },
        focus: { type: 'agent', id: ASKS },
      }),
    )
    // What was open is closed: it would be on top of where it has taken them.
    expect(screen.queryByRole('region', { name: 'Lo que te espera' })).toBeNull()
  })

  it('of a question, goes to the desk of the orchestrator with its task open', async () => {
    const history = start('/')
    await userEvent.click(within(await look()).getByRole('link', { name: '¿De quién es?' }))
    expect(history.location.href).toBe('/?ver=task:t-2')
    await waitFor(() =>
      expect(scene.asked.at(-1)).toMatchObject({
        focus: { type: 'agent', id: who('Orquestador') },
      }),
    )
  })

  it('in the list, takes to the row of whoever asks', async () => {
    const history = start('/lista?estado=working')
    await userEvent.click(
      within(await look()).getByRole('link', { name: 'Responder a un cliente' }),
    )
    // Without the filter, which could be leaving that row out.
    expect(history.location.href).toBe('/lista?ver=approval:a-1')
    await waitFor(() =>
      expect(document.querySelector('tr[aria-current="true"]')?.textContent).toContain(
        'Agente de atención',
      ),
    )
    await userEvent.click(within(await look()).getByRole('link', { name: '¿De quién es?' }))
    await waitFor(() =>
      expect(document.querySelector('tr[aria-current="true"]')?.textContent).toContain(
        'Orquestador',
      ),
    )
  })

  it('from any other page, goes back to the office as they were looking at it', async () => {
    start('/tareas')
    const link = async () =>
      within(await look()).getByRole('link', { name: 'Responder a un cliente' })
    expect((await link()).getAttribute('href')).toBe('/?ver=approval:a-1')
    await userEvent.click(screen.getByRole('link', { name: 'Lista' }))
    await screen.findByRole('heading', { level: 1, name: 'Lista' })
    await userEvent.click(screen.getByRole('link', { name: 'Tareas' }))
    await screen.findByRole('heading', { level: 1, name: 'Tareas' })
    // Whoever does not use the 3D is not taken to it.
    const again = screen.queryByRole('link', { name: 'Responder a un cliente' }) ?? (await link())
    expect(again.getAttribute('href')).toBe('/lista?ver=approval:a-1')
  })

  it('tells of which limit it is when a task has stopped for money, as the task does', async () => {
    items = [
      waiting({ kind: 'budget_task', id: 't-1', title: 'La oferta', detail: 'Tope', desk: null }),
    ]
    const stop = { limitUsd: 0.25, spentUsd: 0.2, neededUsd: 0.083 }
    const broke = (budgetStop: object) => ({
      '/api/tasks/t-1': () =>
        Response.json({ ...detail({ task: { status: 'budget_stopped' } }), budgetStop }),
    })
    start('/lista', broke({ ...stop, scope: 'task', period: 'task' }))
    const own = await look()
    expect(await within(own).findByText(/Con 0,04 \$ más/)).toBeTruthy()
    expect(own.querySelector('[data-waits]')).toBeTruthy()
    cleanup()
    start('/lista', broke({ ...stop, scope: 'day', period: 'day' }))
    const day = await look()
    expect(await within(day).findByText(/Es el tope diario de toda la empresa/)).toBeTruthy()
    // Nobody can do anything about it now: it is there, but it is not in red.
    expect(day.querySelector('[data-waits]')).toBeNull()
  })

  it('says of what cannot be solved here yet that it cannot, and takes to its task', async () => {
    items = [waiting({ kind: 'handoff', id: 'x-1', title: 'Cierre de ventas', dueAt: null })]
    const history = start('/lista')
    const panel = await look('Te espera una cosa')
    expect(panel.textContent).toContain('Pendiente')
    await userEvent.click(within(panel).getByRole('link', { name: 'Cierre de ventas' }))
    expect(history.location.href).toBe('/lista?ver=task:t-1')
  })

  it('is also on the sheet of whoever asks, without the ones of other desks', async () => {
    start(`/lista?ver=agent:${ASKS}`)
    const sheet = await screen.findByRole('region', { name: 'Agente de atención' })
    const link = await within(sheet).findByRole('link', { name: 'Responder a un cliente' })
    expect(link.getAttribute('href')).toBe('/lista?ver=approval:a-1')
    expect(within(sheet).queryByRole('link', { name: '¿De quién es?' })).toBeNull()
  })

  it.each(['/lista', '/organigrama'])(
    'has in red at %s only the agents that wait for whoever is looking',
    async (path) => {
      start(path)
      await button('Te esperan 2 cosas')
      happens(
        withAgents({
          'de atención': { state: 'waiting_approval' },
          'de marketing': { state: 'waiting_approval' },
        }),
      )
      const main = screen.getByRole('main')
      expect(
        await within(main).findAllByText(STATUS.waiting_approval.label, { selector: 'span' }),
      ).toHaveLength(2)
      const red = [...main.querySelectorAll('[data-waits]')].map(
        (mark) => mark.closest('tr, li')?.textContent,
      )
      expect(red).toHaveLength(1)
      expect(red[0]).toContain('Agente de atención')
    },
  )
})

describe('something new that waits', () => {
  /** What an event does: the agent changes at once, and what waits is asked for again. */
  const arrives = async (...next: WaitingItem[]) => {
    items = [...items, ...next]
    happens(withAgents({ 'de atención': { state: 'waiting_approval' } }))
    await act(() => changed('waiting'))
  }

  it('is heard once, with what it is, and not again for the agent that asks', async () => {
    items = []
    start('/lista')
    await button('No te espera nada')
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const heard: string[] = []
    const node = document.querySelector('[aria-live="polite"]')
    new MutationObserver((changes) => {
      for (const { addedNodes } of changes)
        for (const one of addedNodes) heard.push(one.textContent ?? '')
    }).observe(node as Node, { childList: true })
    await arrives(waiting())
    await act(() => vi.advanceTimersByTimeAsync(6000))
    await act(() => changed('waiting'))
    await act(() => vi.advanceTimersByTimeAsync(6000))
    expect(heard).toEqual([
      'Te espera algo nuevo: Responder a un cliente. Lo pide «Agente de atención».',
    ])
  })

  it('that comes with others is said with them', async () => {
    items = []
    start('/lista')
    await button('No te espera nada')
    vi.useFakeTimers({ shouldAdvanceTime: true })
    await arrives(waiting(), asked())
    await act(() => vi.advanceTimersByTimeAsync(3000))
    expect(said()).toBe('Te esperan 2 cosas nuevas.')
  })

  it('is no news when the page opens, nor when it is what is open', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    start('/lista')
    await button('Te esperan 2 cosas')
    await act(() => vi.advanceTimersByTimeAsync(4000))
    expect(said()).not.toContain('Te espera')
    vi.useRealTimers()
    cleanup()
    items = []
    start('/tareas/t-2')
    await button('No te espera nada')
    vi.useFakeTimers({ shouldAdvanceTime: true })
    // The task itself reads the question aloud.
    items = [asked()]
    await act(() => changed('waiting'))
    await act(() => vi.advanceTimersByTimeAsync(3000))
    expect(said()).not.toContain('Te espera algo nuevo')
  })

  it('of somebody who waits for another person is still told as before', async () => {
    items = []
    start('/lista')
    await button('No te espera nada')
    vi.useFakeTimers({ shouldAdvanceTime: true })
    happens(withAgents({ 'de atención': { state: 'waiting_approval' } }))
    await act(() => vi.advanceTimersByTimeAsync(3000))
    expect(said()).toBe('Agente de atención espera aprobación.')
  })
})

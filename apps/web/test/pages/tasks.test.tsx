// @vitest-environment jsdom
import type { Session, TaskCard } from '@office/contracts/api'
import { act, cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { when } from '../../src/format.ts'
import { useDraft } from '../../src/work/draft.ts'
import { changed, open, serve, session, snapshot, who, withAgents } from '../brisa-norte.tsx'
import { ALL, as, card, detail, hoursIn, MARKETING, SOMEBODY } from '../work/tasks.ts'

vi.mock('../../src/office3d/OfficeCanvas.tsx', () => ({ default: () => null }))

const sales =
  snapshot.departments.find(({ name }) => name === 'Marketing y ventas')?.departmentId ?? ''
let me: Session
let tasks: TaskCard[]
/** What has been asked for, as it goes in the address. */
let asked: string[]
beforeEach(() => {
  me = { ...session, grants: ALL }
  tasks = [
    card({ id: 't-1', title: 'Oferta para 90 m²', departmentIds: [sales], assignee: MARKETING }),
    card({
      id: 't-2',
      title: 'Plantas de la entrada',
      status: 'waiting_person',
      requestedBy: SOMEBODY,
    }),
  ]
  asked = []
  useDraft.setState({ text: '', isSending: false, failure: null }, true)
  start()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const start = (more: Parameters<typeof serve>[1] = {}, office = snapshot) =>
  serve(office, {
    '/api/session': () => Response.json(me),
    '/api/tasks': (_request, url) => {
      asked.push(url.split('?')[1] ?? '')
      return Response.json({ tasks, nextCursor: null })
    },
    '/api/tasks/t-9': () => Response.json(detail({ task: { id: 't-9', title: 'Lo que pido' } })),
    ...more,
  })

const rows = async () =>
  within(await screen.findByRole('table', { name: 'Tareas' }))
    .getAllByRole('row')
    .slice(1)
const names = async () =>
  (await rows()).map((row) => within(row).getAllByRole('link')[0]?.textContent)
const said = () => document.querySelector('[aria-live="polite"]')?.textContent

describe('the list of tasks', () => {
  it('says how each one is and who has it, and each one opens', async () => {
    const history = open('/tareas')
    const [offer, plants] = await rows()
    expect(offer?.textContent).toContain('En marcha')
    expect(offer?.textContent).toContain('Agente de marketing')
    expect(offer?.textContent).toContain('Marketing y ventas')
    expect(plants?.textContent).toContain('Espera una respuesta')
    await userEvent.click(screen.getByRole('link', { name: 'Oferta para 90 m²' }))
    expect(history.location.pathname).toBe('/tareas/t-1')
  })

  it('marks what waits for whoever is looking, with words, and nothing for who can do nothing', async () => {
    open('/tareas')
    expect((await rows()).map((row) => row.textContent?.includes('Te espera a ti'))).toEqual([
      false,
      true,
    ])
    cleanup()
    me = as([{ permission: 'work.read', departmentIds: null }], { role: 'auditor' })
    start()
    open('/tareas')
    expect((await rows()).some((row) => row.textContent?.includes('Te espera a ti'))).toBe(false)
    expect(document.querySelector('[data-mine]')).toBeNull()
  })

  it('says nothing of who asked for each one, what it costs or how many there are', async () => {
    open('/tareas')
    await rows()
    const text = screen.getByRole('main').textContent
    expect(text).not.toContain('Nuria')
    expect(text).not.toContain('$')
    expect(text).not.toMatch(/\d+ tareas/)
    expect(screen.queryByRole('combobox', { name: /pidió|persona/i })).toBeNull()
  })

  it('says when each one was asked for and no other hour, and of what came out of another one, none', async () => {
    const later = { updatedAt: '2027-01-03T10:11:00Z', closedAt: '2027-01-03T11:22:00Z' }
    tasks = [
      card({ id: 't-1', title: 'La madre', status: 'done', ...later }),
      card({ id: 't-2', title: 'La hija', status: 'done', parentTaskId: 't-1', ...later }),
    ]
    open('/tareas?cuales=todas')
    const [mother, daughter] = await rows()
    expect(hoursIn(mother?.textContent)).toEqual(hoursIn(when('2027-01-01T09:00:00Z')))
    expect(hoursIn(daughter?.textContent)).toEqual([])
    expect(daughter?.textContent).toContain('Sale de otra tarea')
  })

  it('asks for what the address says, and the filters change it', async () => {
    const history = open(`/tareas?cuales=todas&departamento=${sales}`)
    await rows()
    expect(asked.at(-1)).toBe(`view=all&departmentId=${sales}&limit=30`)
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Agente' }), 'Agente de IT')
    await waitFor(() => expect(asked.at(-1)).toContain(`agentId=${who('de IT')}`))
    expect(history.location.search).toBe(
      `?cuales=todas&departamento=${sales}&agente=${who('de IT')}`,
    )
    // Going back is to leave the list, and not to undo one filter after another.
    expect(history.length).toBe(1)
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Cómo va' }), 'Terminada')
    await userEvent.click(screen.getByRole('radio', { name: 'Abiertas' }))
    // One that has ended is not open: it would leave an empty list that nobody has asked for.
    expect(history.location.search).not.toContain('estado')
  })

  it('tells whoever cannot see it what has come out of a filter', async () => {
    open('/tareas')
    await rows()
    expect(said()).toBe('')
    tasks = tasks.slice(0, 1)
    await userEvent.click(screen.getByRole('radio', { name: 'Cerradas' }))
    await waitFor(() => expect(said()).toBe('Una tarea.'))
    tasks = []
    await userEvent.click(screen.getByRole('radio', { name: 'Todas' }))
    await waitFor(() => expect(said()).toContain('Ninguna tarea así.'))
    await userEvent.click(screen.getByRole('button', { name: 'Ver las abiertas' }))
    expect(screen.getByRole('radio', { name: 'Abiertas' })).toHaveProperty('checked', true)
  })

  it('does not move the rows while the work goes on: whoever is about to press one would press another', async () => {
    open('/tareas')
    expect(await names()).toEqual(['Oferta para 90 m²', 'Plantas de la entrada'])
    const link = screen.getByRole('link', { name: 'Plantas de la entrada' })
    link.focus()
    const [offer, plants] = tasks as [TaskCard, TaskCard]
    tasks = [card({ id: 't-3', title: 'Una nueva' }), { ...plants, status: 'working' }, offer]
    await act(() => changed('tasks'))
    await screen.findByText('Una nueva')
    expect(await names()).toEqual(['Una nueva', 'Oferta para 90 m²', 'Plantas de la entrada'])
    expect(document.activeElement).toBe(link)
  })

  it('puts a new one on top, also when another one has changed since; and what is brought, under them', async () => {
    const [offer, plants] = tasks as [TaskCard, TaskCard]
    const fresh = card({ id: 't-3', title: 'Una nueva' })
    let first = [offer, plants]
    start({
      '/api/tasks': (_request, url) =>
        url.includes('cursor=')
          ? // What was the last one of the first page may come again in the second.
            Response.json({
              tasks: [plants, card({ id: 't-5', title: 'La última' })],
              nextCursor: null,
            })
          : Response.json({ tasks: first, nextCursor: 'mas' }),
    })
    open('/tareas')
    await rows()
    first = [offer, fresh, plants]
    await act(() => changed('tasks'))
    await screen.findByText('Una nueva')
    const now = ['Una nueva', 'Oferta para 90 m²', 'Plantas de la entrada']
    expect(await names()).toEqual(now)
    await userEvent.click(screen.getByRole('button', { name: 'Ver más tareas' }))
    await screen.findByText('La última')
    expect(await names()).toEqual([...now, 'La última'])
    // On coming back both pages are already there, and the one that is in both is still a single one.
    await userEvent.click(screen.getByRole('link', { name: 'Lista' }))
    await screen.findByRole('heading', { level: 1, name: 'Lista' })
    await userEvent.click(screen.getByRole('link', { name: 'Tareas' }))
    await screen.findByText('La última')
    expect((await names()).toSorted()).toEqual([...now, 'La última'].toSorted())
  })

  describe('one that is not any more what was being looked at', () => {
    /** As the server does it: the open ones, or all of them. */
    const listed = (url: string) => {
      const view = new URLSearchParams(url.split('?')[1]).get('view')
      return tasks.filter(
        ({ closedAt }) => view === 'all' || (closedAt === null) === (view === 'open'),
      )
    }
    const ends = (id: string, change: Partial<TaskCard> = {}) => {
      tasks = tasks.map((task) =>
        task.id === id
          ? { ...task, status: 'done', assignee: null, closedAt: '2027-01-01T10:00:00Z', ...change }
          : task,
      )
      return act(() => changed('tasks'))
    }
    beforeEach(() =>
      start({
        '/api/tasks': (_request, url) => Response.json({ tasks: listed(url), nextCursor: null }),
      }),
    )
    const offer = () => screen.queryByRole('link', { name: 'Oferta para 90 m²' })

    it('stays where it was with how it has ended, and with the keyboard, until the filter changes', async () => {
      open('/tareas')
      await rows()
      offer()?.focus()
      await ends('t-1')
      await waitFor(async () => expect((await rows())[0]?.textContent).toContain('Terminada'))
      expect(await names()).toEqual(['Oferta para 90 m²', 'Plantas de la entrada'])
      expect(document.activeElement).toBe(offer())
      // And it goes on there with whatever comes later.
      await ends('t-2', { status: 'cancelled' })
      await waitFor(async () => expect((await rows())[1]?.textContent).toContain('Cancelada'))
      expect(await names()).toEqual(['Oferta para 90 m²', 'Plantas de la entrada'])
      await userEvent.click(screen.getByRole('radio', { name: 'Cerradas' }))
      await waitFor(async () => expect(await names()).toHaveLength(2))
      await userEvent.click(screen.getByRole('radio', { name: 'Abiertas' }))
      expect(await screen.findByText(/No hay ninguna tarea abierta/)).toBeTruthy()
      expect(offer()).toBeNull()
    })

    it('is not there any more on coming back to the page', async () => {
      open('/tareas')
      await rows()
      await ends('t-1')
      await waitFor(async () => expect((await rows())[0]?.textContent).toContain('Terminada'))
      await userEvent.click(screen.getByRole('link', { name: 'Lista' }))
      await screen.findByRole('heading', { level: 1, name: 'Lista' })
      await userEvent.click(screen.getByRole('link', { name: 'Tareas' }))
      await waitFor(async () => expect(await names()).toEqual(['Plantas de la entrada']))
    })

    it('is not there either when it ends while somebody is somewhere else, or looking at other ones', async () => {
      open('/tareas')
      await rows()
      await userEvent.click(screen.getByRole('link', { name: 'Lista' }))
      await screen.findByRole('heading', { level: 1, name: 'Lista' })
      await ends('t-1')
      await userEvent.click(screen.getByRole('link', { name: 'Tareas' }))
      await waitFor(async () => expect(await names()).toEqual(['Plantas de la entrada']))
      await userEvent.click(screen.getByRole('radio', { name: 'Cerradas' }))
      await waitFor(async () => expect(await names()).toEqual(['Oferta para 90 m²']))
      await ends('t-2')
      await userEvent.click(screen.getByRole('radio', { name: 'Abiertas' }))
      expect(await screen.findByText(/No hay ninguna tarea abierta/)).toBeTruthy()
    })

    it('stays when it ends after coming back, although nothing had changed until then', async () => {
      open('/tareas')
      await rows()
      await userEvent.click(screen.getByRole('link', { name: 'Lista' }))
      await screen.findByRole('heading', { level: 1, name: 'Lista' })
      await userEvent.click(screen.getByRole('link', { name: 'Tareas' }))
      await rows()
      await ends('t-1')
      await waitFor(async () => expect((await rows())[0]?.textContent).toContain('Terminada'))
      expect(await names()).toEqual(['Oferta para 90 m²', 'Plantas de la entrada'])
    })

    it('goes when it stops being readable: staying would be to go on saying what it is called', async () => {
      open('/tareas')
      await rows()
      tasks = tasks.slice(1)
      await act(() => changed('tasks'))
      await waitFor(() => expect(offer()).toBeNull())
      expect(await names()).toEqual(['Plantas de la entrada'])
    })
  })

  it('brings the rest when it is asked for', async () => {
    start({
      '/api/tasks': (_request, url) =>
        url.includes('cursor=')
          ? Response.json({ tasks: [card({ id: 't-5', title: 'La última' })], nextCursor: null })
          : Response.json({ tasks, nextCursor: 'mas' }),
    })
    open('/tareas')
    await rows()
    await userEvent.click(screen.getByRole('button', { name: 'Ver más tareas' }))
    await screen.findByText('La última')
    expect(await names()).toHaveLength(3)
    expect(screen.queryByRole('button', { name: 'Ver más tareas' })).toBeNull()
  })

  it('explains to whoever does not read all of the work what it is that they see', async () => {
    me = as([{ permission: 'work.read', departmentIds: [sales] }])
    start()
    open('/tareas')
    await rows()
    expect(
      screen.getByText(/las que han pasado por Marketing y ventas y las que has pedido tú/),
    ).toBeTruthy()
  })
})

describe('asking for something', () => {
  const field = () => screen.findByRole('textbox', { name: '¿Qué necesitas?' })
  const send = () =>
    userEvent.click(screen.getByRole('button', { name: 'Pedírselo al orquestador' }))

  it('sends it and goes to the task', async () => {
    const sent: unknown[] = []
    start({
      'POST /api/tasks': (request) => {
        sent.push(JSON.parse(String(request?.body)))
        return Response.json(card({ id: 't-9', title: 'Lo que pido' }))
      },
    })
    const history = open('/tareas')
    await userEvent.type(await field(), 'Lo que pido')
    await send()
    expect(await screen.findByRole('heading', { level: 1, name: 'Lo que pido' })).toBeTruthy()
    expect(history.location.pathname).toBe('/tareas/t-9')
    expect(sent).toEqual([{ text: 'Lo que pido', budgetUsd: null }])
    expect(useDraft.getState().text).toBe('')
  })

  it('from the office, the task opens next to it', async () => {
    start({ 'POST /api/tasks': () => Response.json(card({ id: 't-9', title: 'Lo que pido' })) })
    const history = open('/')
    await userEvent.type(await field(), 'Lo que pido')
    await send()
    expect(await screen.findByRole('region', { name: 'Lo que pido' })).toBeTruthy()
    expect(history.location.href).toBe('/?ver=task:t-9')
  })

  it('without writing anything, says so and sends nothing', async () => {
    open('/tareas')
    await field()
    await send()
    expect((await field()).getAttribute('aria-invalid')).toBe('true')
    expect(screen.getByText('Escribe qué necesitas.')).toBeTruthy()
  })

  it('keeps what was being written when it fails, and on going from one page to another', async () => {
    start({
      'POST /api/tasks': () =>
        Response.json(
          { error: { code: 'internal', message: 'Ahora no se puede.' } },
          { status: 500 },
        ),
    })
    open('/tareas')
    await userEvent.type(await field(), 'Una cosa larga')
    await send()
    expect(await screen.findByText('Ahora no se puede.')).toBeTruthy()
    expect(await field()).toHaveProperty('value', 'Una cosa larga')
    await userEvent.click(screen.getByRole('link', { name: 'Oficina' }))
    await screen.findByRole('heading', { level: 1, name: /^Oficina/ })
    expect(await field()).toHaveProperty('value', 'Una cosa larga')
  })

  it('when the connection is cut, says that nobody knows whether it has been asked, and where to look', async () => {
    let times = 0
    start({
      'POST /api/tasks': () => {
        times++
        throw new TypeError('Failed to fetch')
      },
    })
    open('/')
    await userEvent.type(await field(), 'Una cosa larga')
    await send()
    const notice = await screen.findByRole('alert')
    expect(notice.textContent).toContain('No se sabe si se ha pedido')
    expect(notice.textContent).not.toContain('No se ha podido pedir')
    expect(await field()).toHaveProperty('value', 'Una cosa larga')
    // All of them, and not only the open ones: it may have ended already, and whoever does not see it asks twice.
    const all = within(notice).getByRole('link', { name: 'Ver todas las tareas' })
    expect(all.getAttribute('href')).toBe('/tareas?cuales=todas')
    await userEvent.click(all)
    await rows()
    // There they still know that it may be twice, and what they had written is still theirs.
    expect(screen.getByText('No se sabe si se ha pedido')).toBeTruthy()
    // It is already where it was going to be sent to look.
    expect(screen.queryByRole('link', { name: 'Ver todas las tareas' })).toBeNull()
    expect(await field()).toHaveProperty('value', 'Una cosa larga')
    await userEvent.clear(await field())
    expect(screen.queryByText('No se sabe si se ha pedido')).toBeNull()
    expect(times).toBe(1)
  })

  it('cannot be sent twice by going to another page while it is on its way', async () => {
    let times = 0
    start({
      'POST /api/tasks': () => {
        times++
        return new Promise(() => {})
      },
    })
    open('/')
    await userEvent.type(await field(), 'Una cosa larga')
    await send()
    await userEvent.click(screen.getByRole('link', { name: 'Tareas' }))
    await rows()
    const button = screen.getByRole('button', { name: /Pidiéndoselo/ })
    await userEvent.click(button)
    expect(times).toBe(1)
  })

  it('from the office it is only offered to whoever can', async () => {
    open('/')
    expect(await field()).toBeTruthy()
    cleanup()
    me = as([{ permission: 'work.read', departmentIds: [sales] }])
    start()
    open('/')
    await screen.findByRole('region', { name: 'Agentes' })
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('button', { name: /Pedírselo/ })).toBeNull()
  })

  it('is not there for whoever cannot, and the list says who can', async () => {
    me = as([{ permission: 'work.read', departmentIds: [sales] }])
    start()
    open('/tareas')
    await rows()
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.getByText(/Encargar trabajo.*lo hacen quienes administran/)).toBeTruthy()
  })

  it('says that the model is the simulated one, and that the orchestrator is stopped', async () => {
    start({}, withAgents({ Orquestador: { halted: true } }))
    open('/tareas')
    await field()
    expect(screen.getAllByText(/modelo simulado/i).length).toBeGreaterThan(0)
    expect(within(screen.getByRole('main')).getByText(/modelo simulado/i)).toBeTruthy()
    expect(await screen.findByText(/El orquestador está parado/)).toBeTruthy()
    cleanup()
    me = { ...me, models: 'live' }
    start()
    open('/tareas')
    await field()
    expect(within(screen.getByRole('main')).queryByText(/modelo simulado/i)).toBeNull()
  })
})

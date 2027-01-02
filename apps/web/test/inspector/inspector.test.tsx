// @vitest-environment jsdom
import type { OfficePlan } from '@office/contracts'
import { act, cleanup, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type OfficeCanvas from '../../src/office3d/OfficeCanvas.tsx'
import { happens, open, plan, serve, snapshot, who, withAgents } from '../brisa-norte.tsx'

/** What the page asks the scene for. It draws nothing here: jsdom has no 3D. */
const scene = vi.hoisted(() => ({ asked: [] as Parameters<typeof OfficeCanvas>[0][] }))
vi.mock('../../src/office3d/OfficeCanvas.tsx', () => ({
  default: (props: Parameters<typeof OfficeCanvas>[0]) => {
    scene.asked.push(props)
    return null
  },
}))
const drawn = () => {
  const last = scene.asked.at(-1)
  if (!last) throw new Error('La página no ha pedido dibujar la oficina')
  return last
}

beforeEach(() => serve())
afterEach(() => {
  cleanup()
  scene.asked.length = 0
  vi.unstubAllGlobals()
})

const panel = (name: string) => screen.findByRole('region', { name })
/** What it says of something, line by line. */
const facts = (sheet: HTMLElement) =>
  Object.fromEntries(
    [...sheet.querySelectorAll('dt')].map((name) => [
      name.textContent,
      name.nextElementSibling?.textContent,
    ]),
  )
const pending = (sheet: HTMLElement) =>
  within(sheet)
    .queryAllByText(/^Pendiente/)
    .map((title) => title.textContent)
const items = (sheet: HTMLElement, title: string) =>
  within(within(sheet).getByRole('heading', { name: title }).parentElement as HTMLElement)
    .getAllByRole('listitem')
    .map((item) => item.textContent)

describe('an agent', () => {
  it('says how it is, what it says and where it is, and goes on saying it live', async () => {
    serve(withAgents({ 'de IT': { state: 'working', detail: 'Copias de seguridad' } }))
    open(`/?ver=agent:${who('de IT')}`)
    const sheet = await panel('Agente de IT')
    expect(sheet.textContent).toContain('Trabajando')
    expect(sheet.textContent).toContain('Copias de seguridad')
    expect(facts(sheet)).toEqual({
      'Dónde está': 'Ciberseguridad e ITEn su mesa',
      Departamento: 'Ciberseguridad e IT',
    })
    expect(pending(sheet)).toEqual(['Pendiente: llega en la fase 3'])

    happens(
      withAgents({
        'de IT': {
          state: 'stuck',
          place: { kind: 'visiting', type: 'agent', id: who('Orquestador') },
        },
      }),
    )
    expect(sheet.textContent).toContain('Atascado')
    expect(facts(sheet)['Dónde está']).toBe('Despacho del jefeJunto a la mesa de Orquestador')
  })

  it.each([
    ['waiting for approval', { state: 'waiting_approval', since: null }],
    ['waiting for somebody', { state: 'waiting_person', since: null }],
    ['waiting for somebody who is not slow', { state: 'waiting_person', since: null, slow: true }],
    ['stopped by somebody', { halted: true }],
    // It starts right when a person answers, and the task says when it was asked for.
    ['working', { state: 'working', detail: 'Preparar la oferta' }],
    ['done', { state: 'done' }],
    ['with nothing to do', { state: 'idle' }],
    ['stuck', { state: 'stuck' }],
    ['out of money', { state: 'budget_stopped' }],
  ] as const)('%s, does not say since when: a person would be timed', async (_what, change) => {
    serve(withAgents({ 'de IT': change }))
    open(`/?ver=agent:${who('de IT')}`)
    const sheet = await panel('Agente de IT')
    expect(sheet.textContent).not.toMatch(/desde/i)
    expect(sheet.textContent).not.toMatch(/\d:\d\d/)
    expect(sheet.textContent).not.toMatch(/lento|tarda/i)
  })

  it('at the desk of a person, says whose desk it is and not that they are together', async () => {
    const visit = { kind: 'visiting', type: 'person', id: who('Laura') } as const
    serve(withAgents({ Orquestador: { place: visit } }))
    open(`/?ver=agent:${who('Orquestador')}`)
    const sheet = await panel('Orquestador')
    expect(facts(sheet)).toEqual({
      'Dónde está': 'Marketing y ventasJunto a la mesa de Laura Benítez',
      Departamento: 'Sin departamentoReparte el trabajo entre los demás.',
    })
  })

  it('without a desk in the plan, says so, and does not offer to go and see it', async () => {
    const bare: OfficePlan = {
      ...plan,
      floors: plan.floors.map((floor) => ({ ...floor, objects: [] })),
    }
    serve(snapshot, { '/api/office/plan': () => planOf(bare) })
    open(`/lista?ver=agent:${who('de IT')}`)
    const sheet = await panel('Agente de IT')
    expect(facts(sheet)['Dónde está']).toBe('En su mesa, todavía sin dibujar')
    expect(within(sheet).queryByRole('link', { name: 'Ver en la oficina' })).toBeNull()
  })
})
const planOf = (plan: OfficePlan) =>
  Response.json({
    current: {
      info: {
        version: 2,
        savedAt: '2026-12-27T09:00:00Z',
        savedBy: { type: 'system', id: null, label: 'Parlix' },
        note: null,
      },
      plan,
    },
  })

describe('a person', () => {
  it('is their job, their department and where their desk is, and nothing else', async () => {
    open(`/?ver=person:${who('Laura')}`)
    const sheet = await panel('Laura Benítez')
    expect(facts(sheet)).toEqual({
      Puesto: 'Responsable comercial',
      Departamento: 'Marketing y ventas',
      'Su mesa': 'Marketing y ventas',
    })
    expect(pending(sheet)).toEqual(['Pendiente: llega en la fase 2'])
    // Section 12: nothing that says whether they are in, since when, or how much they have to do.
    const text = sheet.textContent?.replace('la fase 2', '')
    expect(text).not.toMatch(/\d|presente|ausente|conectad|última|libre|ocupad/i)
  })
})

describe('a room', () => {
  it('says what it is for, how big it is, which agents are in it now and whose desks are there', async () => {
    const visit = { kind: 'visiting', type: 'person', id: who('Laura') } as const
    serve(withAgents({ Orquestador: { place: visit }, marketing: { state: 'working' } }))
    open('/?ver=room:sala-ventas')
    const sheet = await panel('Marketing y ventas')
    expect(facts(sheet)).toEqual({
      'Para qué es': 'Departamento',
      Departamento: 'Marketing y ventas',
      Superficie: '68 m²',
    })
    expect(items(sheet, 'Agentes que están ahora')).toEqual([
      'OrquestadorLibre',
      'Agente de marketingTrabajando',
    ])
    expect(items(sheet, 'Quién tiene aquí su mesa')).toEqual([
      'Agente de marketing, agente',
      'Carla Ferrer',
      'Diego Sanz',
      'Laura Benítez',
    ])
  })

  it('with nobody, says so', async () => {
    open('/?ver=room:cocina')
    const sheet = await panel('Cocina y descanso')
    expect(facts(sheet)).toEqual({ 'Para qué es': 'Zona común', Superficie: '25 m²' })
    expect(within(sheet).getByText('Ninguno.')).toBeTruthy()
    expect(within(sheet).getByText('Nadie todavía.')).toBeTruthy()
  })
})

describe('an object', () => {
  it('says what it is, its real measures, where it is and whose it is', async () => {
    open('/?ver=object:laura-mesa')
    const sheet = await panel('Mesa de 160')
    expect(facts(sheet)).toEqual({
      Medidas: '1,60 × 0,80 m0,74 m de alto',
      'Dónde está': 'Marketing y ventas',
      'De quién es': 'Laura Benítez',
    })
    expect(pending(sheet)).toEqual([])
  })

  it('if it is a device, also says that what is inside is still to come', async () => {
    open('/?ver=object:laura-laptop')
    const sheet = await panel('Portátil')
    expect(within(sheet).getByText('Equipo')).toBeTruthy()
    expect(facts(sheet)['En la mesa de']).toBe('Laura Benítez')
    expect(pending(sheet)).toEqual(['Pendiente: llega en la fase 6'])
  })

  it('that belongs to nobody does not make up an owner', async () => {
    open('/?ver=object:cocina-sofa')
    const sheet = await panel('Sofá de dos plazas')
    expect(Object.keys(facts(sheet))).toEqual(['Medidas', 'Dónde está'])
  })

  it('that is the figure of somebody is that somebody', async () => {
    open('/?ver=object:laura-ocupante')
    expect(await panel('Laura Benítez')).toBeTruthy()
  })
})

describe('the address', () => {
  it('changes with what is opened, and going back opens it again', async () => {
    const history = open('/')
    const agents = await panel('Agentes')
    await userEvent.click(await within(agents).findByRole('link', { name: 'Agente de IT' }))
    expect(await panel('Agente de IT')).toBeTruthy()
    expect(history.location.search).toBe(`?ver=agent:${who('de IT')}`)
    expect(screen.queryByRole('region', { name: 'Agentes' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Cerrar' }))
    expect(await panel('Agentes')).toBeTruthy()
    expect(history.location.search).toBe('')
    act(() => history.back())
    expect(await panel('Agente de IT')).toBeTruthy()
    act(() => history.back())
    expect(await panel('Agentes')).toBeTruthy()
  })

  it.each([
    ['/', 'Oficina'],
    ['/lista', 'Lista'],
    ['/organigrama', 'Organigrama'],
  ])('is still the page of the menu that it was: %s', async (path, name) => {
    open(`${path}?ver=agent:${who('de IT')}`)
    await panel('Agente de IT')
    const link = within(screen.getByRole('navigation', { name: 'Principal' })).getByRole('link', {
      name,
    })
    expect(link.getAttribute('aria-current')).toBe('page')
    // And pressing it goes to the page as it is, with nothing open.
    expect(link.getAttribute('href')).toBe(path)
  })

  it('goes from one thing to another, and the keyboard comes back to the first one', async () => {
    open('/')
    const row = await within(await panel('Agentes')).findByRole('link', { name: 'Agente de IT' })
    row.focus()
    await userEvent.keyboard('{Enter}')
    const sheet = await panel('Agente de IT')
    expect(document.activeElement).toBe(
      within(sheet).getByRole('heading', { name: 'Agente de IT' }),
    )
    within(sheet).getByRole('link', { name: 'Ciberseguridad e IT' }).focus()
    await userEvent.keyboard('{Enter}')
    const room = await panel('Ciberseguridad e IT')
    expect(document.activeElement).toBe(within(room).getAllByRole('heading')[0])
    await userEvent.keyboard('{Escape}')
    await panel('Agentes')
    expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Agente de IT' }))
  })

  it.each([
    ['agent:0a000005-0000-4000-8000-000000000099', 'Ese agente no existe, o ya no.'],
    ['person:nadie', 'Esa ficha no existe, o ya no.'],
    ['room:sala-9', 'Esa sala no está en la planta, o ya no.'],
    ['object:mesa-9', 'Eso no está en la planta, o ya no.'],
    ['device:pc-9', 'Eso no está en la planta, o ya no.'],
    ['patata', 'Eso no está en la planta, o ya no.'],
  ])('of what is not there, %s, says so and closes', async (ver, text) => {
    const history = open(`/?ver=${ver}`)
    const agents = await panel('Agentes')
    expect(within(agents).getByText(text)).toBeTruthy()
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toBe(text)
    expect(history.location.search).toBe('')
    expect(history.length).toBe(1)
  })

  it('of what goes away while it is open, says which one', async () => {
    open(`/lista?ver=person:${who('Laura')}`)
    await panel('Laura Benítez')
    const isLaura = ({ personId }: { personId: string }) => personId === who('Laura')
    happens({ ...snapshot, people: snapshot.people.filter((person) => !isLaura(person)) })
    // That they have no record any more. Never that they are not in the office.
    expect(await screen.findByText('La ficha de Laura Benítez ya no existe.')).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Laura Benítez' })).toBeNull()
  })
})

describe('until everything has come', () => {
  it('says that it is looking for it', async () => {
    serve(snapshot, { '/api/office/snapshot': () => new Promise(() => {}) })
    open(`/?ver=agent:${who('de IT')}`)
    const sheet = await panel('Agente')
    expect(within(sheet).getByText('Buscándolo en la oficina…')).toBeTruthy()
  })

  it('and the plan does not come, shows what does not need it, and tries again', async () => {
    let isBroken = true
    serve(snapshot, {
      '/api/office/plan': () =>
        isBroken
          ? Response.json({ error: { code: 'conflict', message: 'Ahora no.' } }, { status: 409 })
          : planOf(plan),
    })
    open(`/lista?ver=agent:${who('de IT')}`)
    const sheet = await panel('Agente de IT')
    expect(within(sheet).getByText('Libre')).toBeTruthy()
    expect(within(sheet).getByText('La planta no se ha podido cargar')).toBeTruthy()
    expect(facts(sheet)).toEqual({ Departamento: 'Ciberseguridad e IT' })
    isBroken = false
    await userEvent.click(within(sheet).getByRole('button', { name: 'Volver a intentar' }))
    expect(await within(sheet).findByText('En su mesa')).toBeTruthy()
  })
})

describe('in the office', () => {
  const agent = { type: 'agent', id: who('de IT') } as const

  it('what is opened from outside of the drawing is marked in it, and the camera goes there', async () => {
    open(`/?ver=agent:${agent.id}`)
    await panel('Agente de IT')
    await vi.waitFor(() => expect(drawn().selected).toEqual(agent))
    const { focus } = drawn()
    expect(focus).toEqual(agent)
    // A new one would move the camera again, away from where the person has taken it.
    happens(withAgents({ 'de IT': { state: 'done' } }))
    expect(drawn().agents.find(({ agentId }) => agentId === agent.id)?.state).toBe('done')
    expect(drawn().focus).toBe(focus)
  })

  it('what is pressed in the drawing opens, and the camera stays where it is', async () => {
    const history = open('/')
    await panel('Agentes')
    await vi.waitFor(() => expect(drawn().selected).toBeNull())
    act(() => drawn().onSelect?.(agent))
    await panel('Agente de IT')
    expect(drawn().selected).toEqual(agent)
    expect(drawn().focus).toBeNull()
    act(() => drawn().onSelect?.(agent))
    // Outside of the building there is nothing: it closes.
    act(() => drawn().onSelect?.(null))
    await panel('Agentes')
    expect(drawn().selected).toBeNull()
    const { length } = history
    act(() => drawn().onSelect?.(null))
    expect(history.length).toBe(length)
    // And from the list it is a different matter, although it is the same agent.
    await userEvent.click(screen.getByRole('link', { name: 'Agente de IT' }))
    await panel('Agente de IT')
    expect(drawn().focus).toEqual(agent)
  })

  it('is seen from above if the address says so, and it can be changed', async () => {
    const history = open('/?vista=planta')
    await panel('Agentes')
    await vi.waitFor(() => expect(drawn().view).toBe('top'))
    const view = within(screen.getByRole('group', { name: 'Vista' }))
    await userEvent.click(view.getByRole('radio', { name: 'Maqueta' }))
    await vi.waitFor(() => expect(drawn().view).toBe('isometric'))
    expect(history.location.search).toBe('')
    await userEvent.click(view.getByRole('radio', { name: 'Planta' }))
    await vi.waitFor(() => expect(history.location.search).toBe('?vista=planta'))
    expect(history.length).toBe(1)
  })

  it('offers the same thing in a list before getting into the drawing', async () => {
    open(`/?ver=agent:${agent.id}`)
    await panel('Agente de IT')
    const link = await screen.findByRole('link', { name: 'Ver esto mismo en una lista' })
    expect(link.getAttribute('href')).toBe(`/lista?ver=agent:${agent.id}`)
  })
})

// @vitest-environment jsdom
import type { OfficeSnapshot } from '@office/contracts/api'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { happens, open, serve, session, snapshot, who, withAgents } from '../brisa-norte.tsx'

vi.mock('../../src/office3d/OfficeCanvas.tsx', () => ({ default: () => null }))

beforeEach(() => serve())
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** What each row says, cell by cell. */
const rows = async (name: string) =>
  within(await screen.findByRole('table', { name }))
    .getAllByRole('row')
    .slice(1)
    .map((row) => [...row.children].map((cell) => cell.textContent))
const names = async (name: string) => (await rows(name)).map(([first]) => first)
const titles = () => screen.getAllByRole('heading', { level: 2 }).map((title) => title.textContent)
const department = (name: string) =>
  snapshot.departments.find((candidate) => candidate.name === name)?.departmentId ?? ''

describe('the list', () => {
  it('has the agents, the people and the rooms, with what the office knows of each', async () => {
    const visit = { kind: 'visiting', type: 'person', id: who('Laura') } as const
    serve(
      withAgents({
        Orquestador: { place: visit },
        marketing: { state: 'stuck', detail: 'Sin tarifa' },
      }),
    )
    open('/lista')
    expect((await rows('Agentes'))[0]).toEqual([
      'Orquestador',
      'Libre',
      'Marketing y ventasJunto a la mesa de Laura Benítez',
      'Sin departamento',
    ])
    expect(await rows('Agentes')).toContainEqual([
      'Agente de marketing',
      'AtascadoSin tarifa',
      'Marketing y ventasEn su mesa',
      'Marketing y ventas',
    ])
    expect(await rows('Personas')).toContainEqual([
      'Laura Benítez',
      'Responsable comercial',
      'Marketing y ventas',
      'Marketing y ventas',
    ])
    expect(await rows('Salas')).toContainEqual([
      'Marketing y ventas',
      'Departamento',
      'Marketing y ventas',
      '68 m²',
    ])
    expect(titles()).toEqual(['Agentes', 'Personas', 'Salas'])
  })

  it('has the people in alphabetical order and in no other', async () => {
    serve({
      ...snapshot,
      people: [...snapshot.people].reverse(),
      agents: [...snapshot.agents].reverse(),
    })
    open('/lista')
    // The one that hands out the work goes before those who do it.
    expect(await names('Agentes')).toEqual([
      'Orquestador',
      'Agente de administración',
      'Agente de atención',
      'Agente de IT',
      'Agente de marketing',
      'Agente de seguridad',
    ])
    expect(await names('Personas')).toEqual([
      'Carla Ferrer',
      'Diego Sanz',
      'Elena Rivas',
      'Iván Peralta',
      'Laura Benítez',
      'Marta Quiroga',
      'Nuria Campos',
      'Omar Haddad',
      'Pablo Ortega',
      'Sofía Lemos',
    ])
  })

  it('tells whoever cannot see it what has come out of a filter', async () => {
    open('/lista')
    const field = await screen.findByRole('combobox', { name: 'Estado de los agentes' })
    const said = () => document.querySelector('[aria-live="polite"]')?.textContent
    expect(said()).toBe('')
    await userEvent.selectOptions(field, 'Atascado')
    await waitFor(() => expect(said()).toBe('Ningún agente.'))
    await userEvent.selectOptions(field, 'Todos')
    await waitFor(() => expect(said()).toMatch(/^\d+ agentes, \d+ personas, \d+ salas\.$/))
  })

  it('does not count anything', async () => {
    open('/lista')
    await names('Personas')
    expect(screen.getByRole('main').textContent?.replace(/\d+ m²/g, '')).not.toMatch(/\d/)
  })

  it('changes with the office', async () => {
    open('/lista')
    expect((await rows('Agentes'))[3]?.[1]).toBe('Libre')
    happens(withAgents({ 'de IT': { state: 'waiting_approval' } }))
    expect((await rows('Agentes')).find(([name]) => name === 'Agente de IT')?.[1]).toBe(
      'Esperando aprobación',
    )
  })
})

describe('its filters', () => {
  it('are in the address: by department', async () => {
    const sales = department('Marketing y ventas')
    const history = open(`/lista?departamento=${sales}`)
    expect(await names('Agentes')).toEqual(['Agente de marketing'])
    expect(await names('Personas')).toEqual(['Carla Ferrer', 'Diego Sanz', 'Laura Benítez'])
    expect(await names('Salas')).toEqual(['Marketing y ventas'])
    const filter = screen.getByRole('combobox', { name: 'Departamento' })
    await userEvent.selectOptions(filter, 'Dirección')
    expect(history.location.search).toBe(`?departamento=${department('Dirección')}`)
    expect(await names('Personas')).toEqual(['Iván Peralta', 'Marta Quiroga'])
    await userEvent.selectOptions(filter, 'Todos')
    expect(history.location.search).toBe('')
    expect(await names('Salas')).toHaveLength(8)
    // Going back is to leave the list, and not to undo one filter after another.
    expect(history.length).toBe(1)
  })

  it('and by state, which only agents have, and it says so', async () => {
    serve(withAgents({ 'de IT': { state: 'stuck' }, marketing: { halted: true } }))
    const history = open('/lista?estado=stuck')
    expect(await names('Agentes')).toEqual(['Agente de IT'])
    expect(titles()).toEqual(['Agentes'])
    expect(screen.getByText(/ni las personas ni las salas tienen estado/)).toBeTruthy()
    // By what can be read of them: one that has been stopped is not free.
    await userEvent.selectOptions(
      screen.getByRole('combobox', { name: 'Estado de los agentes' }),
      'Parado por una persona',
    )
    expect(await names('Agentes')).toEqual(['Agente de marketing'])
    expect(history.location.search).toBe('?estado=halted')
    await userEvent.click(screen.getByRole('button', { name: 'Verlo todo' }))
    expect(history.location.search).toBe('')
    expect(titles()).toEqual(['Agentes', 'Personas', 'Salas'])
  })

  it('say so when nothing passes them', async () => {
    open(`/lista?estado=stuck&departamento=${department('Dirección')}`)
    expect(await screen.findByText('Ningún agente está así ahora.')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('find also those who belong to no department', async () => {
    open('/lista?departamento=ninguno')
    expect(await names('Agentes')).toEqual(['Orquestador'])
    expect(screen.getByText('Todas las personas tienen departamento.')).toBeTruthy()
    expect(await names('Salas')).toContain('Despacho del jefe')
  })

  it('do not hide everything because of a department that does not exist any more', async () => {
    open('/lista?departamento=d-99')
    expect(await names('Personas')).toHaveLength(10)
    const filter = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Departamento' })
    expect(filter.selectedOptions[0]?.textContent).toBe('Todos')
  })
})

describe('what is opened from it', () => {
  it('is in sight in the list too, although it comes from an address and is far down', async () => {
    const go = vi.spyOn(Element.prototype, 'scrollIntoView')
    open('/lista?ver=room:cocina')
    await screen.findByRole('region', { name: 'Cocina y descanso' })
    expect(go.mock.contexts).toEqual([
      screen.getAllByRole('row').find((row) => row.ariaCurrent === 'true'),
    ])
    // Without moving what is in sight already.
    expect(go).toHaveBeenCalledExactlyOnceWith({ block: 'nearest' })
    go.mockRestore()
  })

  it('goes next to it with its row marked, and from there to the office', async () => {
    const history = open(`/lista?departamento=${department('Ciberseguridad e IT')}`)
    await userEvent.click(await screen.findByRole('link', { name: 'Agente de IT' }))
    const sheet = await screen.findByRole('region', { name: 'Agente de IT' })
    const row = screen.getAllByRole('row').find((row) => row.ariaCurrent === 'true')
    expect(row?.textContent).toContain('Agente de IT')
    expect(history.location.search).toContain('departamento=')
    await userEvent.click(within(sheet).getByRole('link', { name: 'Ver en la oficina' }))
    expect(history.location.href).toBe(`/?ver=agent:${who('de IT')}`)
    expect(await screen.findByRole('region', { name: 'Agente de IT' })).toBeTruthy()
  })
})

describe('with nothing to show', () => {
  const EMPTY: OfficeSnapshot = {
    ...snapshot,
    departments: [],
    agents: [],
    people: [],
  }

  it('says what there is not yet', async () => {
    serve(EMPTY, {
      '/api/session': () => Response.json(session),
      '/api/office/plan': () => Response.json({ current: null }),
    })
    open('/lista')
    expect(await screen.findByText('Todavía no hay ningún agente.')).toBeTruthy()
    expect(screen.getByText('Todavía no hay fichas de personas.')).toBeTruthy()
    expect(screen.getByText('Todavía no hay planta.')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
  })

  it('and without the plan, does not make up where anybody is', async () => {
    serve(snapshot, {
      '/api/office/plan': () =>
        Response.json({ error: { code: 'conflict', message: 'Ahora no.' } }, { status: 409 }),
    })
    open('/lista')
    expect(await screen.findByText('La planta no se ha podido cargar')).toBeTruthy()
    expect((await rows('Agentes'))[0]).toEqual(['Orquestador', 'Libre', 'Sin departamento'])
    expect(titles()).toEqual(['Agentes', 'Personas'])
  })
})

// @vitest-environment jsdom
import { cleanup, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { happens, open, serve, snapshot, who, withAgents } from '../brisa-norte.tsx'

vi.mock('../../src/office3d/OfficeCanvas.tsx', () => ({ default: () => null }))

beforeEach(() => serve())
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

/** The part of the chart that a heading opens, as deep as it goes. */
const branch = async (name: string) =>
  (await screen.findByRole('heading', { name })).closest('li') as HTMLElement
const under = (node: HTMLElement, title: string) =>
  [...(within(node).getByRole('heading', { name: title }).nextElementSibling?.children ?? [])].map(
    (item) => item.textContent,
  )

it('goes from the company to each department, and from there to its people and its agents', async () => {
  open('/organigrama')
  const company = await branch('Brisa Norte')
  const departments = within(company).getAllByRole('heading', { level: 3 })
  expect(departments.map((title) => title.textContent)).toEqual([
    'Atención al cliente',
    'Ciberseguridad e IT',
    'Dirección',
    'Marketing y ventas',
  ])
  const sales = await branch('Marketing y ventas')
  expect(company.contains(sales)).toBe(true)
  expect(under(sales, 'Personas')).toEqual([
    'Carla FerrerComercial interna',
    'Diego SanzTécnico de marketing',
    'Laura BenítezResponsable comercial',
  ])
  expect(under(sales, 'Agentes')).toEqual(['Agente de marketingLibre'])
})

it('has the one that hands out the work over all the departments, and in none of them', async () => {
  open('/organigrama')
  const orchestrator = await screen.findByRole('link', { name: 'Orquestador' })
  const above = screen.getByRole('heading', { name: 'Brisa Norte' }).nextElementSibling
  expect(above?.contains(orchestrator)).toBe(true)
  expect(above?.textContent).toBe('OrquestadorLibre')
  expect(screen.queryByRole('heading', { name: 'Sin departamento' })).toBeNull()
})

it('does not leave out whoever has no department', async () => {
  const people = snapshot.people.map((person) =>
    person.personId === who('Laura') ? { ...person, departmentId: null } : person,
  )
  serve({ ...snapshot, people })
  open('/organigrama')
  const alone = await branch('Sin departamento')
  expect(under(alone, 'Personas')).toEqual(['Laura BenítezResponsable comercial'])
  expect(within(alone).getByText('Ninguno todavía.')).toBeTruthy()
})

it('says that who leads each department is still to come, and names nobody', async () => {
  open('/organigrama')
  const text = await screen.findByText('Quién lleva cada departamento.')
  expect(text.previousSibling?.textContent).toBe('Pendiente: llega en la fase 2')
})

it('is live, and everybody in it can be opened', async () => {
  open('/organigrama')
  await branch('Brisa Norte')
  happens(withAgents({ marketing: { state: 'done' } }))
  expect(under(await branch('Marketing y ventas'), 'Agentes')).toEqual([
    'Agente de marketingTerminado',
  ])
  await userEvent.click(screen.getByRole('link', { name: 'Laura Benítez' }))
  const sheet = await screen.findByRole('region', { name: 'Laura Benítez' })
  const see = within(sheet).getByRole('link', { name: 'Ver en la oficina' })
  expect(see.getAttribute('href')).toBe(`/?ver=person:${who('Laura')}`)
  const marked = [...document.querySelectorAll('[aria-current="true"]')]
  expect(marked.map((entry) => entry.textContent)).toEqual(['Laura BenítezResponsable comercial'])
})

it('of a company with nothing yet, is only the company', async () => {
  serve({ ...snapshot, departments: [], agents: [], people: [] })
  open('/organigrama')
  expect(
    within(await branch('Brisa Norte')).getByText('Todavía no hay departamentos.'),
  ).toBeTruthy()
})

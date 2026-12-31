// @vitest-environment jsdom
import { brisaNorte } from '@office/testkit'
import { cleanup, render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, expect, it } from 'vitest'
import { PageTitle } from '../../src/frame/PageTitle.tsx'
import { Standalone } from '../../src/frame/Standalone.tsx'
import { type OpenSession, SessionContext } from '../../src/frame/session.ts'
import { SidePanel } from '../../src/ui/index.ts'

afterEach(cleanup)

const session: OpenSession = {
  user: { id: 'u-1', name: 'Marta Quiroga', email: 'marta@brisanorte.example' },
  organization: brisaNorte,
  organizations: [],
  role: 'owner',
  personId: null,
  grants: [],
  models: 'live',
}
const page = (title: string) => (
  <StrictMode>
    <SessionContext value={session}>
      <PageTitle key={title}>{title}</PageTitle>
    </SessionContext>
  </StrictMode>
)

it('leaves the keyboard alone when the app opens, and brings it on arriving to another page', () => {
  const { rerender } = render(page('Oficina'))
  expect(document.activeElement).toBe(document.body)
  expect(document.title).toBe('Oficina · Brisa Norte')
  rerender(page('Lista'))
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Lista', level: 1 }))
  expect(document.title).toBe('Lista · Brisa Norte')
})

it('counts what is not a page of the company as another one: from there one arrives too', () => {
  const alone = (title?: string) => (
    <StrictMode>
      <Standalone title={title} text="La dirección está mal escrita." />
    </StrictMode>
  )
  const { rerender } = render(page('Lista'))
  rerender(alone('Esta página no existe'))
  const title = screen.getByRole('heading', { name: 'Esta página no existe', level: 1 })
  expect(document.activeElement).toBe(title)
  expect(document.getElementById(title.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
    'La dirección está mal escrita.',
  )
  expect(document.title).toBe('Esta página no existe · Parlix Office')
  // On the way, while it finds out who is looking, there is nothing to say yet.
  rerender(alone())
  rerender(page('Oficina'))
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Oficina' }))
})

it('goes before the panel that the page opens with, for whoever comes with the keyboard', async () => {
  render(page('Lista'))
  cleanup()
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
  render(
    <SessionContext value={session}>
      <PageTitle>Oficina</PageTitle>
      <SidePanel title="Agente de IT" onClose={() => {}}>
        Libre
      </SidePanel>
    </SessionContext>,
    { wrapper: StrictMode },
  )
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Oficina' }))
})

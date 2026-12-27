// @vitest-environment jsdom
import { brisaNorte } from '@office/testkit'
import { cleanup, render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, expect, it } from 'vitest'
import { PageTitle } from '../../src/frame/PageTitle.tsx'
import { type OpenSession, SessionContext } from '../../src/frame/session.ts'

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

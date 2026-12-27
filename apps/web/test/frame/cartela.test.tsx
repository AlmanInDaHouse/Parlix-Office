// @vitest-environment jsdom
import type { OfficePlan } from '@office/contracts'
import type { PlanVersion } from '@office/contracts/api'
import { brisaNorte } from '@office/testkit'
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createQueryClient, read } from '../../src/api/queries.ts'
import { Cartela } from '../../src/frame/Cartela.tsx'
import { type OpenSession, SessionContext } from '../../src/frame/session.ts'
import { useLive } from '../../src/live/store.ts'

const session: OpenSession = {
  user: { id: 'u-1', name: 'Marta Quiroga', email: 'marta@brisanorte.example' },
  organization: brisaNorte,
  organizations: [],
  role: 'owner',
  personId: null,
  grants: [],
  models: 'simulated',
}
const saved = (plan: OfficePlan): PlanVersion => ({
  plan,
  info: {
    version: 4,
    savedAt: new Date(2026, 11, 7, 18, 40).toISOString(),
    savedBy: { type: 'user', id: 'u-1', label: 'Marta Quiroga' },
    note: null,
  },
})

function show(current: PlanVersion | null, who: OpenSession = session) {
  const client = createQueryClient()
  client.setQueryData(read('getPlan').queryKey, { current })
  render(
    <QueryClientProvider client={client}>
      <SessionContext value={who}>
        <Cartela />
      </SessionContext>
    </QueryClientProvider>,
  )
  return screen.getByRole('region', { name: 'Datos de la planta' })
}

beforeEach(() => {
  vi.stubGlobal('fetch', () => new Promise(() => {}))
  useLive.setState({ connection: 'live' })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the title block', () => {
  it('says what plan this is: company, floor, real size, version and who saved it', () => {
    const text = show(saved(brisaNorte.plan)).textContent
    for (const fact of [
      'Brisa Norte',
      'Planta baja',
      '22 × 15 m',
      'Versión 4',
      '7 dic 2026',
      'Marta Quiroga',
    ]) {
      expect(text).toContain(fact)
    }
  })

  it('says how the connection is, and only there', () => {
    show(saved(brisaNorte.plan))
    expect(screen.getByRole('status').textContent).toBe('En directo')
  })

  it.each([
    ['connecting', 'Conectando…'],
    ['reconnecting', 'Sin conexión, reintentando…'],
  ] as const)('says «%s» with words', (connection, text) => {
    useLive.setState({ connection })
    show(saved(brisaNorte.plan))
    expect(screen.getByRole('status').textContent).toBe(text)
  })

  it('says that the answers are not real while the model is not, and what that means', () => {
    const text = show(saved(brisaNorte.plan)).textContent
    expect(text).toContain('Modelo simulado')
    expect(text).toContain('respuestas de prueba')
    // On a phone, where that does not fit, it is with the rest of what is folded.
    expect(screen.getByText('Las respuestas son de prueba, no de una IA')).toBeTruthy()
    cleanup()
    const real = show(saved(brisaNorte.plan), { ...session, models: 'live' }).textContent
    expect(real).not.toMatch(/simulado|de prueba/)
  })

  it('on a phone is folded, and its button says whether it is open', async () => {
    show(saved(brisaNorte.plan))
    const button = screen.getByRole('button', { name: 'Datos de la planta' })
    const facts = document.getElementById(button.getAttribute('aria-controls') ?? '')
    const state = () => [button.ariaExpanded, facts?.classList.contains('max-lg:hidden')]
    expect(state()).toEqual(['false', true])
    await userEvent.click(button)
    expect(state()).toEqual(['true', false])
  })

  it('does not make up a version for a company without a plan', () => {
    const text = show(null).textContent
    expect(text).toContain('Sin planta todavía')
    expect(text).not.toMatch(/Versión|×/)
  })
})

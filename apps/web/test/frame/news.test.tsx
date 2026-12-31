// @vitest-environment jsdom
import type { AgentLive } from '@office/contracts/api'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAgentNews } from '../../src/frame/useAgentNews.ts'
import { useLive } from '../../src/live/store.ts'
import { Announcer } from '../../src/ui/index.ts'

const agent = (name: string, change: Partial<AgentLive> = {}): AgentLive => ({
  agentId: name,
  name: `Agente de ${name}`,
  departmentId: null,
  orchestrator: false,
  color: '#1d5a4b',
  state: 'working',
  place: { kind: 'desk' },
  slow: false,
  halted: false,
  detail: null,
  taskId: null,
  deadlineAt: null,
  since: '2026-12-27T09:00:00Z',
  ...change,
})
const NAMES = ['ventas', 'IT', 'cuentas', 'correo']
/** The office as it is now: whoever is not named goes on working. */
const now = (changes: Record<string, Partial<AgentLive>> = {}) =>
  act(() =>
    useLive.setState({
      snapshot: {
        seq: 1,
        at: '2026-12-27T09:00:00Z',
        departments: [],
        people: [],
        devices: [],
        agents: NAMES.map((name) => agent(name, changes[name])),
      },
    }),
  )
const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms))
const said = () => document.querySelector('[aria-live="polite"]')?.textContent
const setup = () => {
  function Frame() {
    useAgentNews()
    return <Announcer />
  }
  render(<Frame />)
}

beforeEach(() => {
  vi.useFakeTimers()
  useLive.setState({ snapshot: null })
})
afterEach(() => {
  cleanup()
  vi.runAllTimers()
  vi.useRealTimers()
})

it('how everybody was when the page opened is no news', () => {
  setup()
  now({ ventas: { state: 'stuck' } })
  pass(5000)
  expect(said()).toBe('')
})

it.each<[Partial<AgentLive>, string]>([
  [{ state: 'waiting_approval' }, 'Agente de IT espera aprobación.'],
  [{ state: 'waiting_person' }, 'Agente de IT espera a una persona.'],
  [{ state: 'stuck' }, 'Agente de IT se ha atascado.'],
  [{ state: 'budget_stopped' }, 'Agente de IT se ha parado por presupuesto.'],
  [{ halted: true }, 'Agente de IT está parado por una persona.'],
  [{ state: 'done' }, 'Agente de IT ha terminado.'],
])('tells what asks for somebody, and what is finished: %o', (change, text) => {
  setup()
  now()
  now({ IT: change })
  pass(2000)
  expect(said()).toBe(text)
})

it('says nothing of who is free, at work or slow', () => {
  setup()
  now({ IT: { state: 'stuck' }, ventas: { state: 'done' } })
  now({
    IT: { state: 'idle' },
    cuentas: { slow: true },
    correo: { detail: 'Oferta para Clínica Sol' },
  })
  pass(5000)
  expect(said()).toBe('')
})

it('tells together what happens together', () => {
  setup()
  now()
  now({ IT: { state: 'waiting_approval' } })
  pass(500)
  now({ IT: { state: 'waiting_approval' }, ventas: { state: 'waiting_approval' } })
  pass(500)
  const three = { state: 'waiting_approval' } as const
  now({ IT: three, ventas: three, cuentas: three, correo: { state: 'done' } })
  pass(900)
  expect(said()).toBe('')
  pass(100)
  expect(said()).toBe('Tres agentes esperan aprobación. Agente de correo ha terminado.')
})

it('does not ask for somebody who is not needed any more, and does not lose what was finished', () => {
  setup()
  now()
  now({ IT: { state: 'waiting_person' }, ventas: { state: 'done' } })
  pass(500)
  now({ ventas: { state: 'idle' } })
  pass(2000)
  expect(said()).toBe('Agente de ventas ha terminado.')
})

it('tells it again when it happens again, also after having been without a connection', () => {
  setup()
  now()
  now({ IT: { state: 'stuck' } })
  pass(2000)
  now()
  pass(6000)
  expect(said()).toBe('')
  now({ IT: { state: 'stuck' } })
  pass(2000)
  expect(said()).toBe('Agente de IT se ha atascado.')
})

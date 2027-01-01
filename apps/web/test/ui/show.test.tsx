// @vitest-environment jsdom
import { AgentState } from '@office/contracts'
import { STATUS } from '@office/scene/status'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiCallError } from '../../src/api/client.ts'
import {
  AgentStatus,
  type AgentStatusProps,
  Announcer,
  announce,
  Blank,
  Failure,
  Loading,
  Notice,
  Pending,
  Table,
  Tabs,
} from '../../src/ui/index.ts'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('AgentStatus', () => {
  const calm = { slow: false, halted: false }

  it.each(AgentState.options)(
    'says «%s» with a drawing and with words, not only a colour',
    (state) => {
      const { container } = render(<AgentStatus agent={{ ...calm, state }} />)
      expect(container.textContent).toBe(STATUS[state].label)
      expect(container.querySelector('path')?.getAttribute('d')).toBe(STATUS[state].icon)
      expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true')
    },
  )

  it('says that it is slow, and that a person has stopped it before anything else', () => {
    const { container, rerender } = render(
      <AgentStatus agent={{ state: 'working', slow: true, halted: false }} />,
    )
    expect(container.textContent).toBe('Trabajando, va lento')
    rerender(<AgentStatus agent={{ state: 'working', slow: true, halted: true }} />)
    expect(container.textContent).toBe('Parado por una persona')
  })

  it('has the red pencil only when whoever is looking has to answer', () => {
    const waits = (agent: AgentStatusProps['agent'], isMine = true) =>
      render(<AgentStatus {...{ agent, isMine }} />).container.querySelector('[data-waits]') !==
      null
    expect(AgentState.options.filter((state) => waits({ ...calm, state }))).toEqual([
      'waiting_approval',
      'waiting_person',
    ])
    expect(AgentState.options.filter((state) => waits({ ...calm, state }, false))).toEqual([])
    // Somebody has already seen to it.
    expect(waits({ state: 'waiting_approval', slow: false, halted: true })).toBe(false)
  })
})

describe('Table', () => {
  const rooms = [
    { id: 'it', name: 'Ciberseguridad e IT', area: '42 m²' },
    { id: 'sales', name: 'Marketing y ventas', area: '68 m²' },
  ]
  const columns = [
    { key: 'name', title: 'Sala', cell: (room: (typeof rooms)[number]) => room.name },
    {
      key: 'area',
      title: 'Superficie',
      isNumber: true,
      cell: (room: (typeof rooms)[number]) => room.area,
    },
  ]

  it('has a name, and every value belongs to its row and to its column', () => {
    render(<Table caption="Salas" columns={columns} rows={rooms} rowKey={({ id }) => id} />)
    const table = screen.getByRole('table', { name: 'Salas' })
    const heads = within(table).getAllByRole('columnheader')
    expect(heads.map((head) => [head.textContent, head.getAttribute('scope')])).toEqual([
      ['Sala', 'col'],
      ['Superficie', 'col'],
    ])
    const row = within(table).getByRole('row', { name: /Marketing/ })
    expect(within(row).getByRole('rowheader').textContent).toBe('Marketing y ventas')
    expect(within(row).getByRole('cell').textContent).toBe('68 m²')
  })

  it('marks the one that is open, also for whoever does not see the colour', () => {
    render(
      <Table caption="Salas" columns={columns} rows={rooms} rowKey={({ id }) => id} current="it" />,
    )
    expect(screen.getByRole('row', { current: true }).textContent).toContain('Ciberseguridad')
  })
})

describe('Tabs', () => {
  const tabs = [
    { key: 'pieces', label: 'Piezas', content: 'Mesas y sillas' },
    { key: 'people', label: 'Personas', content: 'Marta y Laura' },
    { key: 'versions', label: 'Versiones', content: 'La primera' },
  ]

  it('shows one at a time, and the arrows go from one to another and around', async () => {
    render(<Tabs label="Qué poner" tabs={tabs} />)
    expect(screen.getByRole('tablist', { name: 'Qué poner' })).toBeTruthy()
    expect(screen.getByRole('tabpanel', { name: 'Piezas' }).textContent).toBe('Mesas y sillas')
    await userEvent.tab()
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Piezas' }))
    await userEvent.keyboard('{ArrowRight}')
    expect(document.activeElement).toBe(
      screen.getByRole('tab', { name: 'Personas', selected: true }),
    )
    expect(screen.getAllByRole('tabpanel')).toHaveLength(1)
    expect(screen.getByRole('tabpanel', { name: 'Personas' }).textContent).toBe('Marta y Laura')
    await userEvent.keyboard('{ArrowRight}{ArrowRight}')
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe('Piezas')
    await userEvent.keyboard('{End}')
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe('Versiones')
    await userEvent.keyboard('{Home}{ArrowLeft}')
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe('Versiones')
  })

  it('is a single stop for the keyboard: from the tab, straight to what it shows', async () => {
    render(<Tabs label="Qué poner" tabs={tabs} />)
    await userEvent.tab()
    await userEvent.tab()
    expect(document.activeElement).toBe(screen.getByRole('tabpanel'))
  })

  it('can be led from outside, for the ones that live in the address', async () => {
    const onChange = vi.fn()
    const { rerender } = render(
      <Tabs label="Qué poner" tabs={tabs} current="people" onChange={onChange} />,
    )
    await userEvent.click(screen.getByRole('tab', { name: 'Versiones' }))
    expect(onChange).toHaveBeenCalledExactlyOnceWith('versions')
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe('Personas')
    rerender(<Tabs label="Qué poner" tabs={tabs} current="versions" onChange={onChange} />)
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe('Versiones')
  })
})

describe('Notice', () => {
  it('interrupts only for a problem that has just happened', () => {
    const { container, rerender } = render(<Notice>Laura ya tiene sitio.</Notice>)
    expect(container.querySelector('[role]')).toBeNull()
    rerender(
      <Notice tone="done" isNews>
        Versión 4 guardada.
      </Notice>,
    )
    expect(screen.getByRole('status').textContent).toBe('Versión 4 guardada.')
    rerender(
      <Notice tone="problem" title="No se ha guardado" isNews>
        Marta ha guardado otra versión.
      </Notice>,
    )
    expect(screen.getByRole('alert').textContent).toContain('No se ha guardado')
    rerender(<Notice tone="problem">La puerta no cabe.</Notice>)
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('what a screen shows when it has nothing to show', () => {
  it('says what it is waiting for', () => {
    render(<Loading>Montando la oficina…</Loading>)
    expect(screen.getByText('Montando la oficina…')).toBeTruthy()
  })

  it('is a single wait while one thing comes after another, and not one that blinks', () => {
    vi.useFakeTimers()
    const { container, rerender } = render(<Loading key="plan">Buscando la planta…</Loading>)
    const showsUpIn = () => (container.firstElementChild as HTMLElement).style.animationDelay
    expect(showsUpIn()).toBe('300ms')
    vi.advanceTimersByTime(200)
    rerender(<Loading key="office">Montando la oficina…</Loading>)
    expect(showsUpIn()).toBe('100ms')
    vi.advanceTimersByTime(500)
    rerender(<Loading key="pictures">Montando la oficina…</Loading>)
    expect(showsUpIn()).toBe('-400ms')
    rerender(<p>La oficina</p>)
    rerender(<Loading key="plan">Buscando la planta…</Loading>)
    expect(showsUpIn()).toBe('300ms')
  })

  describe('for whoever cannot see it', () => {
    const said = () => document.querySelector('[aria-live]')?.textContent
    const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms))
    const both = (wait: React.ReactNode) => (
      <>
        <Announcer />
        {wait}
      </>
    )

    it('says it aloud if it takes a while, and once', () => {
      vi.useFakeTimers()
      const { rerender } = render(both(<Loading key="file">Montando la oficina…</Loading>))
      pass(900)
      expect(said()).toBe('')
      pass(200)
      expect(said()).toBe('Montando la oficina…')
      // The file is here, and now it is being drawn: for a person nothing has changed.
      rerender(both(<Loading key="office">Montando la oficina…</Loading>))
      pass(100)
      expect(said()).toBe('Montando la oficina…')
      rerender(both(<Loading key="agents">Buscando a los agentes…</Loading>))
      pass(100)
      expect(said()).toBe('Montando la oficina…Buscando a los agentes…')
    })

    it('does not say it if by then it is over', () => {
      vi.useFakeTimers()
      const { rerender } = render(both(<Loading>Buscando la planta…</Loading>))
      pass(900)
      rerender(both(null))
      pass(2000)
      expect(said()).toBe('')
    })

    it('does not leave there what is already old', () => {
      vi.useFakeTimers()
      render(<Announcer />)
      act(() => announce('Tres agentes esperan aprobación.'))
      expect(said()).toBe('Tres agentes esperan aprobación.')
      pass(5000)
      expect(said()).toBe('')
    })
  })

  it('says the error as the server wrote it, and tries again', async () => {
    const onRetry = vi.fn()
    render(<Failure error={new ApiCallError('offline', 'No hay conexión.')} onRetry={onRetry} />)
    expect(screen.getByRole('alert').textContent).toContain('No hay conexión.')
    await userEvent.click(screen.getByRole('button', { name: 'Volver a intentar' }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it('does not offer to try again what would be answered the same', () => {
    render(
      <Failure error={new ApiCallError('forbidden', 'No tienes permiso.')} onRetry={() => {}} />,
    )
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('says when what is missing will arrive', () => {
    const { container } = render(<Pending phase={3}>Aquí verás lo que hace cada agente.</Pending>)
    expect(container.textContent).toContain('Pendiente: llega en la fase 3')
    expect(container.textContent).toContain('Aquí verás lo que hace cada agente.')
  })

  it('is a title, a sentence and, if there is something to do, how', () => {
    render(
      <Blank title="Todavía no hay planta" action={<a href="/editor">Montar la oficina</a>}>
        Dibújala tú, o deja que salga una con tus departamentos.
      </Blank>,
    )
    expect(screen.getByRole('heading', { name: 'Todavía no hay planta' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Montar la oficina' })).toBeTruthy()
  })
})

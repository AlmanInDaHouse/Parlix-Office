// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Button, SidePanel, WithPanel } from '../../src/ui/index.ts'

afterEach(cleanup)

const focused = () => document.activeElement

/** An office with something that is always there, and what is opened in its place. */
function Office({ keyed, takesFocus = true }: { keyed: boolean; takesFocus?: boolean }) {
  const [open, setOpen] = useState<string | null>(null)
  return (
    <WithPanel
      panel={
        open ? (
          <SidePanel
            key={keyed ? open : undefined}
            title={open}
            takesFocus={takesFocus}
            onClose={() => setOpen(null)}
          >
            <Button onClick={() => setOpen(null)}>Borrar y salir</Button>
          </SidePanel>
        ) : (
          <SidePanel key={keyed ? 'always' : undefined} title="Agentes">
            Seis agentes
          </SidePanel>
        )
      }
    >
      <Button onClick={() => setOpen('Cocina')}>Abrir la cocina</Button>
      <Button>Otra cosa</Button>
    </WithPanel>
  )
}

describe.each([
  ['another one takes its place', false],
  ['it leaves the page', true],
])('a panel opened with the keyboard, when %s', (_name, keyed) => {
  const setup = async () => {
    render(<Office keyed={keyed} />, { wrapper: StrictMode })
    const opener = screen.getByRole('button', { name: 'Abrir la cocina' })
    opener.focus()
    await userEvent.keyboard('{Enter}')
    expect(focused()).toBe(screen.getByRole('heading', { name: 'Cocina' }))
    return opener
  }

  it('gives it back to where it was, also if what had it is gone with the panel', async () => {
    const opener = await setup()
    await userEvent.tab()
    await userEvent.tab()
    expect(focused()).toBe(screen.getByRole('button', { name: 'Borrar y salir' }))
    await userEvent.keyboard('{Enter}')
    expect(screen.queryByRole('region', { name: 'Cocina' })).toBeNull()
    expect(focused()).toBe(opener)
  })

  it('gives it back straight away: on the way it is never nowhere', async () => {
    const opener = await setup()
    const cameFrom = vi.fn()
    opener.addEventListener('focusin', ({ relatedTarget }) => cameFrom(relatedTarget))
    const title = screen.getByRole('heading', { name: 'Cocina' })
    await userEvent.keyboard('{Escape}')
    expect(cameFrom.mock.lastCall).toEqual([title])
    expect(focused()).toBe(opener)
  })

  it('does not call back whoever has gone on to something else', async () => {
    const opener = await setup()
    const calledBack = vi.fn()
    opener.addEventListener('focusin', calledBack)
    const elsewhere = screen.getByRole('button', { name: 'Otra cosa' })
    elsewhere.focus()
    screen.getByRole('button', { name: 'Cerrar' }).click()
    await screen.findByRole('region', { name: 'Agentes' })
    expect(focused()).toBe(elsewhere)
    expect(calledBack).not.toHaveBeenCalled()
  })
})

describe('a panel opened with the mouse', () => {
  it('moves nobody', async () => {
    render(<Office keyed takesFocus={false} />)
    const opener = screen.getByRole('button', { name: 'Abrir la cocina' })
    await userEvent.click(opener)
    expect(screen.getByRole('region', { name: 'Cocina' })).toBeTruthy()
    expect(focused()).toBe(opener)
  })
})

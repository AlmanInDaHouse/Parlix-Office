// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Button, SidePanel, TextField, WithPanel } from '../../src/ui/index.ts'

afterEach(cleanup)

const focused = () => document.activeElement

/** An office with something that is always there, and what is opened in its place. */
function Office({ keyed }: { keyed: boolean }) {
  const [open, setOpen] = useState<string | null>(null)
  return (
    <WithPanel
      panel={
        open ? (
          <SidePanel key={keyed ? open : undefined} title={open} onClose={() => setOpen(null)}>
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

  it('gives it back in the same step: nobody gets to see that it is nowhere', async () => {
    const opener = await setup()
    fireEvent.keyDown(screen.getByRole('heading', { name: 'Cocina' }), { key: 'Escape' })
    // Before anything else is done, or drawn, or told to a screen reader.
    await null
    expect(focused()).toBe(opener)
  })

  it('gives it back to where it was opened from, also after looking out of it', async () => {
    const opener = await setup()
    await userEvent.tab({ shift: true })
    expect(focused()).toBe(screen.getByRole('button', { name: 'Otra cosa' }))
    await userEvent.tab()
    expect(focused()).toBe(screen.getByRole('button', { name: 'Cerrar' }))
    await userEvent.keyboard('{Escape}')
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

describe('Escape', () => {
  const open = async (inside: React.ReactNode = null) => {
    const onClose = vi.fn()
    render(
      <WithPanel
        panel={
          <SidePanel title="Cocina" onClose={onClose}>
            {inside}
          </SidePanel>
        }
      >
        <Button>Otra cosa</Button>
        <TextField label="Buscar" type="search" />
      </WithPanel>,
      { wrapper: StrictMode },
    )
    return onClose
  }

  it('closes what is open from anywhere on the page', async () => {
    const onClose = await open()
    screen.getByRole('button', { name: 'Otra cosa' }).focus()
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('in a field of the page is for the field, and if somebody has used it, for them', async () => {
    const onClose = await open(
      <Button onKeyDown={(event) => event.preventDefault()}>Con su Escape</Button>,
    )
    screen.getByRole('searchbox').focus()
    await userEvent.keyboard('{Escape}')
    screen.getByRole('button', { name: 'Con su Escape' }).focus()
    await userEvent.keyboard('{Escape}')
    expect(onClose).not.toHaveBeenCalled()
  })

  it('does nothing when there is nothing that closes', async () => {
    render(<SidePanel title="Agentes">Seis</SidePanel>)
    const isLeft = fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(isLeft).toBe(true)
    expect(screen.queryByRole('button', { name: 'Cerrar' })).toBeNull()
  })
})

describe('a panel opened with the mouse', () => {
  const setup = async () => {
    render(<Office keyed />, { wrapper: StrictMode })
    const opener = screen.getByRole('button', { name: 'Abrir la cocina' })
    await userEvent.click(opener)
    expect(screen.getByRole('region', { name: 'Cocina' })).toBeTruthy()
    return opener
  }

  it('moves nobody', async () => {
    const opener = await setup()
    expect(focused()).toBe(opener)
  })

  it('leaves the keyboard to the field that asks for it', async () => {
    function Rename() {
      const [isOpen, setOpen] = useState(false)
      return (
        <WithPanel
          panel={
            isOpen && (
              <SidePanel title="La cocina" onClose={() => setOpen(false)}>
                <TextField label="Nombre" autoFocus />
              </SidePanel>
            )
          }
        >
          <Button onClick={() => setOpen(true)}>Cambiar el nombre</Button>
        </WithPanel>
      )
    }
    render(<Rename />, { wrapper: StrictMode })
    const opener = screen.getByRole('button', { name: 'Cambiar el nombre' })
    await userEvent.click(opener)
    expect(focused()).toBe(screen.getByRole('textbox', { name: 'Nombre' }))
    await userEvent.keyboard('{Escape}')
    expect(focused()).toBe(opener)
  })

  it('takes it when what opened it is not there any more: they would be left without it', async () => {
    function Agents() {
      const [open, setOpen] = useState<string | null>(null)
      return open ? (
        <SidePanel title={open} onClose={() => setOpen(null)}>
          Libre
        </SidePanel>
      ) : (
        <Button onClick={() => setOpen('Agente de IT')}>Agente de IT</Button>
      )
    }
    render(<Agents />, { wrapper: StrictMode })
    await userEvent.click(screen.getByRole('button', { name: 'Agente de IT' }))
    expect(focused()).toBe(screen.getByRole('heading', { name: 'Agente de IT' }))
  })

  it('gives the keyboard back to whoever has gone into it on their own', async () => {
    await setup()
    const last = screen.getByRole('button', { name: 'Otra cosa' })
    last.focus()
    await userEvent.tab()
    expect(focused()).toBe(screen.getByRole('button', { name: 'Cerrar' }))
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('region', { name: 'Cocina' })).toBeNull()
    expect(focused()).toBe(last)
  })
})

it('leaves the keyboard on the page when what opened the panel is gone too', async () => {
  // Like the row of a room in a list, when the room is deleted from its own panel.
  function Rooms() {
    const [rooms, setRooms] = useState(['Cocina'])
    const [open, setOpen] = useState(false)
    return (
      <main tabIndex={-1}>
        {rooms.map((room) => (
          <Button key={room} onClick={() => setOpen(true)}>
            {room}
          </Button>
        ))}
        {open && (
          <SidePanel title="La cocina" onClose={() => setOpen(false)}>
            <Button
              onClick={() => {
                setRooms([])
                setOpen(false)
              }}
            >
              Borrar la sala
            </Button>
          </SidePanel>
        )}
      </main>
    )
  }
  render(<Rooms />, { wrapper: StrictMode })
  screen.getByRole('button', { name: 'Cocina' }).focus()
  await userEvent.keyboard('{Enter}')
  screen.getByRole('button', { name: 'Borrar la sala' }).focus()
  await userEvent.keyboard('{Enter}')
  expect(screen.queryByRole('region')).toBeNull()
  expect(focused()).toBe(screen.getByRole('main'))
})

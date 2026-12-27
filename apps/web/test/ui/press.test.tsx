// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Button, IconButton } from '../../src/ui/index.ts'

afterEach(cleanup)

describe('Button', () => {
  it('does not send the form it is in unless it is asked to', async () => {
    const onSubmit = vi.fn((event: { preventDefault(): void }) => event.preventDefault())
    render(
      <form onSubmit={onSubmit}>
        <Button>Añadir una sala</Button>
        <Button type="submit">Guardar versión</Button>
      </form>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Añadir una sala' }))
    expect(onSubmit).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Guardar versión' }))
    expect(onSubmit).toHaveBeenCalledOnce()
  })

  it('says what it is doing while it works, keeps the focus and ignores more presses', async () => {
    const onSubmit = vi.fn((event: { preventDefault(): void }) => event.preventDefault())
    const onClick = vi.fn()
    const form = (busy: string | false) => (
      <form onSubmit={onSubmit}>
        <Button type="submit" busy={busy} onClick={onClick}>
          Guardar versión
        </Button>
      </form>
    )
    const { rerender } = render(form(false))
    const button = screen.getByRole('button')
    button.focus()
    rerender(form('Guardando…'))
    expect(button.textContent).toBe('Guardando…')
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(button)
    await userEvent.click(button)
    await userEvent.keyboard('{Enter}')
    expect(onClick).not.toHaveBeenCalled()
    expect(onSubmit).not.toHaveBeenCalled()
  })
})

describe('IconButton', () => {
  it('has a name to be read, and shows it to whoever gets to it with the keyboard', async () => {
    render(<IconButton label="Deshacer" icon="undo" />)
    const button = screen.getByRole('button', { name: 'Deshacer' })
    expect(button.textContent).toBe('')
    await userEvent.tab()
    expect(document.activeElement).toBe(button)
    expect(button.textContent).toBe('Deshacer')
    await userEvent.keyboard('{Escape}')
    expect(button.textContent).toBe('')
  })

  it('says whether it is on when it is something that stays on', () => {
    const { rerender } = render(<IconButton label="Paredes" icon="plus" isPressed={false} />)
    expect(screen.getByRole('button', { pressed: false })).toBeTruthy()
    rerender(<IconButton label="Paredes" icon="plus" isPressed />)
    expect(screen.getByRole('button', { pressed: true })).toBeTruthy()
    rerender(<IconButton label="Paredes" icon="plus" />)
    expect(screen.getByRole('button').hasAttribute('aria-pressed')).toBe(false)
  })
})

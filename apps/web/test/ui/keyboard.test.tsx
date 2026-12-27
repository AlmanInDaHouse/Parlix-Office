// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode, useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Announcer, Button, TextField } from '../../src/ui/index.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const focused = () => document.activeElement
const button = (name: string) => screen.getByRole('button', { name })
/** What the keyboard is taken to, and whether the page moves so that it is seen. */
const watch = () => {
  const spy = vi.spyOn(HTMLElement.prototype, 'focus')
  return () =>
    spy.mock.contexts.map((node, i) => [node, spy.mock.calls[i]?.[0]?.preventScroll ?? false])
}
/** What is around every page, and it can have the keyboard. */
const page = { wrapper: ({ children }: { children: React.ReactNode }) => <Page>{children}</Page> }
function Page({ children }: { children: React.ReactNode }) {
  return (
    <StrictMode>
      <main tabIndex={-1}>{children}</main>
    </StrictMode>
  )
}

/** Like «Volver a intentar»: what it does takes it away. */
function Retry() {
  const [isLost, setLost] = useState(true)
  return isLost ? (
    <Button onClick={() => setLost(false)}>Volver a intentar</Button>
  ) : (
    <p>Aquí está</p>
  )
}

describe('when what had the keyboard cannot have it any more', () => {
  it('because it has gone with what it did, it goes to what was around it', async () => {
    render(<Retry />, page)
    await userEvent.tab()
    await userEvent.keyboard('{Enter}')
    expect(screen.getByText('Aquí está')).toBeTruthy()
    expect(focused()).toBe(screen.getByRole('main'))
  })

  it('because it has been switched off, too', async () => {
    function Save() {
      const [isSaved, setSaved] = useState(false)
      return (
        <Button disabled={isSaved} onClick={() => setSaved(true)}>
          Guardar
        </Button>
      )
    }
    render(<Save />, page)
    await userEvent.tab()
    await userEvent.keyboard('{Enter}')
    expect(button('Guardar').matches(':disabled')).toBe(true)
    expect(focused()).toBe(screen.getByRole('main'))
  })

  it('because somebody else has deleted it, it goes to the list where it was', async () => {
    const rows = (names: string[]) => (
      <ul tabIndex={-1} aria-label="Salas">
        {names.map((name) => (
          <li key={name}>
            <Button>{name}</Button>
          </li>
        ))}
      </ul>
    )
    const { rerender } = render(rows(['Cocina', 'Archivo']), page)
    button('Cocina').focus()
    rerender(rows(['Archivo']))
    await act(async () => {})
    expect(focused()).toBe(screen.getByRole('list'))
  })
})

describe('nobody is moved', () => {
  it('when they have left it on their own, whatever changes afterwards', async () => {
    const { rerender } = render(<Button>Guardar</Button>, page)
    await userEvent.click(button('Guardar'))
    ;(focused() as HTMLElement).blur()
    rerender(
      <>
        <Button>Guardar</Button>
        <p>Versión 4 guardada.</p>
      </>,
    )
    await act(async () => {})
    expect(focused()).toBe(document.body)
  })

  it('when what goes away is something else', async () => {
    const { rerender } = render(
      <>
        <Button>Guardar</Button>
        <Button>Borrar</Button>
      </>,
      page,
    )
    button('Guardar').focus()
    rerender(<Button>Guardar</Button>)
    await act(async () => {})
    expect(focused()).toBe(button('Guardar'))
  })
})

describe('the page', () => {
  it('moves so that it is seen where the keyboard is, for whoever uses it', async () => {
    render(<Retry />, page)
    await userEvent.tab()
    const moves = watch()
    await userEvent.keyboard('{Enter}')
    expect(moves().at(-1)).toEqual([screen.getByRole('main'), false])
  })

  it('stays where it is for whoever uses the mouse', async () => {
    render(<Retry />, page)
    const moves = watch()
    await userEvent.click(button('Volver a intentar'))
    expect(moves().at(-1)).toEqual([screen.getByRole('main'), true])
  })

  it('takes for the keyboard what a screen reader presses: it comes without any key', async () => {
    render(<Retry />, page)
    await userEvent.click(screen.getByRole('main'))
    button('Volver a intentar').focus()
    const moves = watch()
    await act(async () => button('Volver a intentar').click())
    expect(moves().at(-1)).toEqual([screen.getByRole('main'), false])
  })
})

describe('a form that has not gone through', () => {
  /** The answer comes from the server, a bit later: until then nobody knows what is wrong. */
  let answer = () => {}
  function Form() {
    const [errors, setErrors] = useState<Record<string, string>>({})
    return (
      <form
        onSubmit={(event) => {
          event.preventDefault()
          answer = () => setErrors({ place: 'Elige una sala.', note: 'Es muy larga.' })
        }}
      >
        <Announcer />
        <TextField label="Nombre" />
        <TextField label="Sala" error={errors.place} />
        <TextField label="Nota" error={errors.note} />
        <Button type="submit">Guardar</Button>
      </form>
    )
  }

  it('takes the keyboard to the first thing to put right', async () => {
    render(<Form />, page)
    button('Guardar').focus()
    await userEvent.keyboard('{Enter}')
    act(answer)
    expect(focused()).toBe(screen.getByRole('textbox', { name: 'Sala' }))
    // That one is read on coming to it. The others have to be said.
    expect(document.querySelector('[aria-live]')?.textContent).toBe('Nota: Es muy larga.')
  })

  it('says what is wrong with the field that has it already: coming to it reads nothing', async () => {
    render(<Form />, page)
    const place = screen.getByRole('textbox', { name: 'Sala' })
    await userEvent.type(place, 'Cocina{Enter}')
    act(answer)
    expect(focused()).toBe(place)
    expect(document.querySelector('[aria-live]')?.textContent).toContain('Sala: Elige una sala.')
  })

  it('leaves alone whoever has gone on to something else meanwhile', async () => {
    render(<Form />, page)
    button('Guardar').focus()
    await userEvent.keyboard('{Enter}')
    const name = screen.getByRole('textbox', { name: 'Nombre' })
    name.focus()
    act(answer)
    expect(focused()).toBe(name)
  })

  it('leaves alone whoever goes on writing where they were', async () => {
    render(<Form />, page)
    const name = screen.getByRole('textbox', { name: 'Nombre' })
    await userEvent.type(name, 'Coci{Enter}na')
    act(answer)
    expect(focused()).toBe(name)
  })
})

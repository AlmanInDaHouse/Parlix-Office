// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Announcer, Check, Choice, SelectField, TextArea, TextField } from '../../src/ui/index.ts'

afterEach(cleanup)

/** What a screen reader says after the name of a field. */
const descriptionOf = (field: HTMLElement) =>
  (field.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent)
    .join(' ')

describe.each([
  ['TextField', TextField],
  ['TextArea', TextArea],
] as const)('%s', (_name, Field) => {
  it('is found by its label, and pressing the label takes you to it', async () => {
    render(<Field label="Nombre de la sala" />)
    await userEvent.click(screen.getByText('Nombre de la sala'))
    expect(document.activeElement).toBe(screen.getByLabelText('Nombre de la sala'))
  })

  it('says with it the hint and what is wrong', () => {
    const { rerender } = render(<Field label="Nombre" hint="Se escribe en el suelo de la sala." />)
    const field = screen.getByLabelText('Nombre')
    expect(descriptionOf(field)).toBe('Se escribe en el suelo de la sala.')
    expect(field.getAttribute('aria-invalid')).not.toBe('true')
    rerender(<Field label="Nombre" hint="Se escribe en el suelo." error="Ya hay otra así." />)
    expect(descriptionOf(field)).toBe('Se escribe en el suelo. Ya hay otra así.')
    expect(field.getAttribute('aria-invalid')).toBe('true')
  })

  it('has nothing to say when there is nothing to say', () => {
    render(<Field label="Nombre" />)
    expect(screen.getByLabelText('Nombre').hasAttribute('aria-describedby')).toBe(false)
  })

  it('says in its label that it can be left empty', () => {
    render(<Field label="Nota" isOptional />)
    expect(screen.getByLabelText('Nota (opcional)')).toBeTruthy()
  })
})

describe('what is wrong with a field', () => {
  const said = () => document.querySelector('[aria-live]')?.textContent
  const form = (error?: string) => (
    <>
      <Announcer />
      <TextField label="Nombre" error={error} />
      <TextField label="Nota" />
    </>
  )

  it('is said when it comes up, with the name of the field: nobody is there to read it', async () => {
    const { rerender } = render(form())
    screen.getByLabelText('Nota').focus()
    rerender(form('Ya hay otra así.'))
    expect(said()).toBe('Nombre: Ya hay otra así.')
    // Nobody has sent anything, and whoever is writing in the next one goes on.
    expect(document.activeElement).toBe(screen.getByLabelText('Nota'))
    rerender(form())
    expect(said()).toBe('Nombre: Ya hay otra así.')
  })

  it('is not news when the page comes with it', () => {
    render(form('Ya hay otra así.'))
    expect(said()).toBe('')
  })
})

describe('TextField', () => {
  it('says in what it is measured', () => {
    render(<TextField label="Ancho" unit="m" inputMode="decimal" />)
    expect(descriptionOf(screen.getByLabelText('Ancho'))).toBe('m')
  })
})

describe('SelectField', () => {
  it('is the list of the browser, with its label', async () => {
    const onChange = vi.fn()
    render(
      <SelectField label="Suelo" defaultValue="oak" onChange={(e) => onChange(e.target.value)}>
        <option value="oak">Roble</option>
        <option value="tile">Baldosa</option>
      </SelectField>,
    )
    const list = screen.getByLabelText('Suelo')
    expect(list.tagName).toBe('SELECT')
    await userEvent.selectOptions(list, 'Baldosa')
    expect(onChange).toHaveBeenCalledExactlyOnceWith('tile')
  })
})

describe('Check', () => {
  it('can be pressed on its words, and says its hint', async () => {
    const onChange = vi.fn()
    render(
      <Check
        label="Enseñar solo a quien no tiene sitio"
        hint="Los demás ya están en la planta."
        onChange={(event) => onChange(event.target.checked)}
      />,
    )
    await userEvent.click(screen.getByText('Enseñar solo a quien no tiene sitio'))
    expect(onChange).toHaveBeenCalledExactlyOnceWith(true)
    expect(descriptionOf(screen.getByRole('checkbox'))).toBe('Los demás ya están en la planta.')
  })
})

describe('Choice', () => {
  const options = [
    { value: 'system', label: 'Como el sistema' },
    { value: 'light', label: 'Claro' },
    { value: 'dark', label: 'Oscuro' },
  ] as const

  it('is a question with its answers, and only one can be right', async () => {
    const onChange = vi.fn()
    render(<Choice label="Aspecto" options={options} value="system" onChange={onChange} />)
    expect(screen.getByRole('group', { name: 'Aspecto' })).toBeTruthy()
    expect(screen.getAllByRole('radio')).toHaveLength(3)
    expect(screen.getByRole('radio', { checked: true })).toBe(
      screen.getByLabelText('Como el sistema'),
    )
    await userEvent.click(screen.getByText('Oscuro'))
    expect(onChange).toHaveBeenCalledExactlyOnceWith('dark')
  })

  it('explains an answer when it needs it', () => {
    render(
      <Choice
        label="Papel"
        value="employee"
        onChange={() => {}}
        options={[
          { value: 'employee', label: 'Empleado', hint: 'Ve y corrige su ficha.' },
          { value: 'auditor', label: 'Auditor', hint: 'Solo lee los registros.' },
        ]}
      />,
    )
    expect(descriptionOf(screen.getByLabelText('Auditor'))).toBe('Solo lee los registros.')
  })

  it('does not mix with another one that asks the same', async () => {
    render(
      <>
        <Choice label="Aspecto" options={options} value="light" onChange={() => {}} />
        <Choice label="Aspecto" options={options} value="dark" onChange={() => {}} />
      </>,
    )
    expect(screen.getAllByRole('radio', { checked: true })).toHaveLength(2)
  })
})

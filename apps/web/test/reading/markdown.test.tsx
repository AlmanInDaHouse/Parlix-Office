// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { Markdown } from '../../src/reading/Markdown.tsx'

afterEach(cleanup)
const show = (text: string) => render(<Markdown text={text} top={2} />).container

describe('a text in Markdown', () => {
  it('has its headings under the title of the page, and never above it', () => {
    show('# Tarifa\n\n## Equipos\n\n###### Nota\n\n## Instalación')
    expect(
      screen.getAllByRole('heading').map((title) => `${title.tagName} ${title.textContent}`),
    ).toEqual(['H2 Tarifa', 'H3 Equipos', 'H4 Nota', 'H3 Instalación'])
  })

  it('that is only a part of another one starts right under the title of the page too', () => {
    show('### Instalación\n\n#### Tubos')
    expect(screen.getAllByRole('heading').map(({ tagName }) => tagName)).toEqual(['H2', 'H3'])
  })

  it('has its tables, with the prices to the right', () => {
    show('| Concepto | Precio |\n| --- | --- |\n| Split \\| pared | 1.120,00 € |\n| Tubo | 28 € |')
    const table = within(screen.getByRole('table'))
    expect(table.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
      'Concepto',
      'Precio',
    ])
    expect(table.getByText('Split | pared')).toBeTruthy()
    expect(table.getByText('1.120,00 €').className).toContain('text-right')
    expect(table.getByText('Split | pared').className).not.toContain('text-right')
  })

  it('has its lists, also one inside of another, and its bold', () => {
    const page = show('- **Pago.** 40 % al aceptar\n- Otro\n  - Dentro\n\n1. Uno\n2. Dos')
    expect(page.querySelectorAll('ul')).toHaveLength(2)
    expect(page.querySelector('ul ul')?.textContent).toBe('Dentro')
    expect(page.querySelectorAll('ol > li')).toHaveLength(2)
    expect(page.querySelector('strong')?.textContent).toBe('Pago.')
  })

  it('joins the lines of a paragraph and undoes what was escaped', () => {
    const page = show('Una línea\ny otra con 5 \\* 3.\n\nOtro párrafo.')
    expect([...page.querySelectorAll('p')].map((one) => one.textContent)).toEqual([
      'Una línea y otra con 5 * 3.',
      'Otro párrafo.',
    ])
  })
})

describe('whatever somebody from outside has written in it', () => {
  it.each([
    '<img src=x onerror="alert(1)">',
    '<script>alert(1)</script>',
    '<a href="javascript:alert(1)">pulsa</a>',
    '| <b>x</b> |\n| --- |\n| <iframe src="//malo.example"></iframe> |',
  ])('is read and never becomes part of the page: %s', (text) => {
    const page = show(text)
    expect(page.querySelector('img, script, a, b, iframe')).toBeNull()
    expect(page.textContent).toContain('<')
  })

  it('does not become something to press: where it leads can be read', () => {
    const page = show('[Tu banco](https://malo.example/entrar)')
    expect(page.querySelector('a')).toBeNull()
    expect(page.textContent).toContain('https://malo.example/entrar')
  })
})

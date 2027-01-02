// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { type Block, parseMarkdown, piecesOf } from '../../src/reading/markdown.ts'

// One that cannot be drawn, whatever the reason: the next one may be a reason that nobody has thought of.
vi.mock('../../src/reading/markdown.ts', async (original) => {
  const real = await original<typeof import('../../src/reading/markdown.ts')>()
  return {
    ...real,
    parseMarkdown: (text: string) => {
      if (text.startsWith('ROMPE')) throw new RangeError('Maximum call stack size exceeded')
      return real.parseMarkdown(text)
    },
  }
})
const { Markdown } = await import('../../src/reading/Markdown.tsx')

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})
const show = (text: string) => render(<Markdown text={text} top={2} />).container

/** Everything that would be read of it, also what goes inside of something else. */
function readAll(blocks: readonly Block[]) {
  const left = [...blocks]
  for (let block = left.pop(); block; block = left.pop()) {
    if (block.type === 'quote') for (const one of block.blocks) left.push(one)
    else if (block.type === 'list')
      for (const item of block.items) for (const one of item) left.push(one)
    else if (block.type === 'table')
      for (const row of [block.header, ...block.rows]) row.forEach(piecesOf)
    else if (block.type === 'heading' || block.type === 'paragraph') piecesOf(block.text)
  }
}
/** In a busy computer everything takes longer, but not a hundred times: what does is that it grows by itself. */
const ENOUGH_MS = 1500
function timeOf(text: string) {
  const start = performance.now()
  readAll(parseMarkdown(text))
  return performance.now() - start
}

describe('a text that has been written to do harm', () => {
  it.each([
    ['quotes inside of quotes', '>'.repeat(2000)],
    ['lists inside of lists', `${'- + '.repeat(500)}fin`],
    [
      'lists, each one further in',
      Array.from({ length: 500 }, (_, n) => `${'  '.repeat(n)}- a`).join('\n'),
    ],
    ['quotes and lists, in turns', `${'> - '.repeat(800)}fin`],
  ])('is still read, without falling down: %s', (_what, text) => {
    const page = show(text)
    // What is too far in is still there, as it was written.
    const signs = (written: string) => written.replace(/[^>+a-z]/g, '').slice(-3)
    expect(signs(page.textContent ?? '')).toBe(signs(text))
    let [deep, node] = [0, page.querySelector('ul, blockquote')]
    for (; node; node = node.querySelector('ul, blockquote')) deep++
    expect(deep).toBeLessThan(12)
  })

  it('does not stop the page: a title with thousands of spaces', () => {
    expect(timeOf(`# a${' '.repeat(5000)}b`)).toBeLessThan(ENOUGH_MS)
  })

  it('takes as long as it is, whatever it is made of', () => {
    // biome-ignore format: one under the other they would take the whole screen.
    const signs = [
      '#', ' ', '\t', '-', '+', '*', '**', '_', '`', '``', '>', '|', '\\', '1.', '~~~', ':', '--', 'a', '.',
      '[', '](', '\n', '\u2028', '\u00a0',
    ]
    const slow: string[] = []
    for (const one of signs) {
      for (const other of signs) {
        for (const [start, end] of [
          ['', ''],
          ['# ', ' x'],
          ['**', ' x'],
          ['|', '|\n|--|\n|a|'],
        ]) {
          const text = start + (one + other).repeat(30_000 / (one + other).length) + end
          if (timeOf(text) > ENOUGH_MS) slow.push(JSON.stringify([start, one, other, end]))
        }
      }
    }
    expect(slow).toEqual([])
  }, 120_000)

  it('does not make a table bigger than what is written: many columns and many rows', () => {
    const [columns, rows] = [1000, 1000]
    const page = show(
      `|${'a|'.repeat(columns)}\n|${'--|'.repeat(columns)}\n${'|1|\n'.repeat(rows)}`,
    )
    expect(page.querySelectorAll('tbody tr')).toHaveLength(rows)
    expect(page.querySelectorAll('td').length).toBeLessThanOrEqual(2 * rows)
  })

  it('can have as many parts as it wants', () => {
    const text = 'a\n\n'.repeat(200_000)
    expect(parseMarkdown(text)).toHaveLength(200_000)
  })

  it('that cannot be drawn is read as it was written, and nothing else goes with it', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { rerender } = render(
      <>
        <Markdown text={'ROMPE <b>esto</b>\n  - y esto'} top={2} />
        <p>Lo de al lado</p>
      </>,
    )
    expect(screen.getByText('Lo de al lado')).toBeTruthy()
    expect(document.body.textContent).toContain('ROMPE <b>esto</b>\n  - y esto')
    // Another text is another chance.
    rerender(<Markdown text="**Bien**" top={2} />)
    expect(document.querySelector('strong')?.textContent).toBe('Bien')
  })
})

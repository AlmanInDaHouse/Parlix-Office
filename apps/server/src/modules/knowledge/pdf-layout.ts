import type { StructuredTextItem } from 'unpdf'
import { toTable } from './csv.ts'
import { TITLE_MAX } from './passages.ts'

interface Cell {
  text: string
  from: number
  to: number
}

/** A line of a page. It has several cells when there are wide gaps between its words. */
export interface PdfLine {
  cells: Cell[]
  size: number
  y: number
}

/** With fewer than these, what a page has is a stamp or its number, and the rest is a picture. */
const LETTERS_PER_PAGE = 30

/** How many lines a cell can take and still have the next one beside it. */
const LINES_PER_CELL = 12

/**
 * The lines of a page, in the order in which they were written and not by their place on it: that way
 * two columns of text do not get mixed up. A table is written cell by cell, so what goes beside one
 * of the last lines is another cell of that line.
 */
export function toLines(items: StructuredTextItem[]): PdfLine[] {
  const lines: PdfLine[] = []
  let spaced = false
  for (const { str, x, y, width, fontSize } of items) {
    if (!str.trim()) {
      spaced = true
      continue
    }
    const size = Math.round(fontSize * 2) / 2
    const beside = lines.slice(-LINES_PER_CELL).findLast((line) => {
      const end = line.cells.at(-1)?.to ?? 0
      return Math.abs(line.y - y) <= line.size / 2 && x > end - line.size
    })
    const last = beside?.cells.at(-1)
    const gap = last ? x - last.to : 0
    if (!beside || !last) {
      lines.push({ cells: [{ text: str, from: x, to: x + width }], size, y })
    } else if (gap > beside.size) {
      beside.cells.push({ text: str, from: x, to: x + width })
    } else {
      last.text += (spaced || gap > beside.size * 0.15 ? ' ' : '') + str
      last.to = x + width
    }
    spaced = false
  }
  return lines
}

/** All the pages as one text, with its titles and its tables. Null when it is a scan. */
export function toMarkdown(pages: PdfLine[][]): string | null {
  const letters = pages.map(lettersOf)
  const written = letters.filter((count) => count > 0)
  if (written.length < pages.length / 2 || sum(written) < LETTERS_PER_PAGE * written.length) {
    return null
  }
  const { sizes, spacing } = measure(pages.flat())
  const blocks = pages.flatMap((lines, index) =>
    letters[index] === 0
      ? `(La página ${index + 1} no tiene texto que se pueda leer.)`
      : group(lines, sizes, spacing).map((block) => write(block, sizes)),
  )
  // A word cut at the end of a line is one word again.
  return `${blocks.join('\n\n').replace(/(\p{Ll})[-\u00AD]\n(\p{Ll})/gu, '$1$2')}\n`
}

const sum = (numbers: number[]) => numbers.reduce((total, number) => total + number, 0)
const textOf = ({ cells }: PdfLine) => cells.map(({ text }) => text.trim()).join(' | ')
/** How much they are going to take when they are written, with their line breaks. */
export const lengthOf = (lines: PdfLine[]) => sum(lines.map((line) => textOf(line).length + 1))
const lettersOf = (lines: PdfLine[]) =>
  lines
    .map(textOf)
    .join('')
    .replace(/[^\p{L}\p{N}]/gu, '').length

/** The sizes of the titles, from the biggest down, and how far apart two lines of a paragraph are. */
function measure(lines: PdfLine[]) {
  const written = new Map<number, number>()
  for (const line of lines)
    written.set(line.size, (written.get(line.size) ?? 0) + lettersOf([line]))
  const [body = 0] = [...written].sort(([, one], [, other]) => other - one)[0] ?? []
  const gaps = lines
    .map((line, at) => ((lines[at - 1]?.y ?? 0) - line.y) / line.size)
    .filter((gap) => gap > 0.8 && gap < 3)
    .sort((one, other) => one - other)
  return {
    sizes: [...written.keys()].filter((size) => size > body * 1.1).sort((a, b) => b - a),
    spacing: gaps[Math.floor(gaps.length / 4)] ?? 1.2,
  }
}

interface Block {
  kind: 'title' | 'table' | 'text'
  lines: PdfLine[]
}

function group(lines: PdfLine[], sizes: number[], spacing: number): Block[] {
  const blocks: Block[] = []
  for (const line of lines) {
    const block = blocks.at(-1)
    const above = block?.lines.at(-1)
    const kind = kindOf(line, sizes)
    const drop = above ? above.y - line.y : 0
    const near = drop > 0 && drop < spacing * line.size * 1.35
    const follows =
      block?.kind === 'table'
        ? kind === 'table' || (near && isRestOfCell(line, block.lines[0]))
        : block?.kind === kind && near && above?.size === line.size
    if (block && follows) block.lines.push(line)
    else blocks.push({ kind, lines: [line] })
  }
  return blocks
}

/** A cell with two lines leaves the second one alone. With a capital letter it is something else. */
function isRestOfCell({ cells: [cell, ...others], size }: PdfLine, header: PdfLine | undefined) {
  if (!cell || others.length > 0 || /^\s*\p{Lu}/u.test(cell.text)) return false
  return header?.cells.some(({ from }) => Math.abs(from - cell.from) < size / 2) ?? false
}

function kindOf(line: PdfLine, sizes: number[]): Block['kind'] {
  if (line.cells.length > 1) return 'table'
  const text = textOf(line)
  return sizes.includes(line.size) && text.length <= TITLE_MAX && /\p{L}/u.test(text)
    ? 'title'
    : 'text'
}

function write({ kind, lines }: Block, sizes: number[]): string {
  if (kind === 'text' || (lines.length === 1 && kind === 'table'))
    return lines.map(textOf).join('\n')
  if (kind === 'table') return writeTable(lines)
  const level = sizes.indexOf(lines[0]?.size ?? 0) + 1
  return `${'#'.repeat(Math.min(level, 6))} ${lines.map(textOf).join(' ')}`
}

/**
 * The first line only counts as the header when everything below falls into its columns. If not,
 * a number could end up under the word «Precio» without being one.
 */
function writeTable(lines: PdfLine[]): string {
  const columns = lines[0]?.cells ?? []
  const rows: string[][] = []
  let clear = !columns.some(({ text }) => /\d/.test(text))
  for (const { cells } of lines) {
    const row = place(cells, columns)
    const above = rows.at(-1)
    if (row && above && cells.length === 1) {
      for (const [at, text] of row.entries()) above[at] = `${above[at] ?? ''} ${text}`
    } else {
      clear &&= row !== null
      rows.push(row ?? cells.map(({ text }) => text))
    }
  }
  return toTable(rows, clear).trimEnd()
}

/** Each cell in the closest column. Null when two of them fall into the same one. */
function place(cells: Cell[], columns: Cell[]): string[] | null {
  const row = columns.map(() => '')
  for (const { text, from, to } of cells) {
    const apart = columns.map((column) => Math.max(column.from - to, from - column.to, 0))
    const at = apart.indexOf(Math.min(...apart))
    if (row[at]) return null
    row[at] = text
  }
  return row
}

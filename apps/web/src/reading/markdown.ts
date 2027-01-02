/**
 * The little Markdown that our documents have: titles, lists, tables, bold. It gives back data and never HTML, so
 * whatever somebody from outside writes is only ever text.
 *
 * It may also be written to do harm. So how long it takes depends on how long the text is and on nothing else: no
 * form here has two parts that could share the same signs, and nothing goes back over what it has already read.
 */
export type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; isOrdered: boolean; start: number; items: Block[][] }
  | { type: 'table'; header: string[]; rows: string[][] }
  | { type: 'quote'; blocks: Block[] }
  | { type: 'code'; text: string }
  /** As it was written, signs and all. */
  | { type: 'plain'; text: string }
  | { type: 'line' }

/** A list inside of a list inside of another: further in than this nobody follows it, and it is left as it is. */
const DEEPEST = 6

const HEADING = /^ {0,3}(#{1,6})(?=[ \t])/
const ITEM = /^( *)(?:[-*+]|(\d{1,9})[.)])(?=\s)/
const FENCE = /^ {0,3}(?:```|~~~)/
const QUOTE = /^ {0,3}> ?/

export function parseMarkdown(text: string): Block[] {
  return blocksOf(text.replace(/\r\n?/g, '\n').split('\n'), 0)
}

function blocksOf(lines: readonly string[], depth: number): Block[] {
  if (depth > DEEPEST) return [{ type: 'plain', text: lines.join('\n') }]
  const blocks: Block[] = []
  let at = 0
  /** All the lines from here on that are like this, and goes past them. */
  const take = (isIn: (line: string, index: number) => boolean) => {
    const from = at
    while (at < lines.length && isIn(lines[at] ?? '', at - from)) at++
    return lines.slice(from, at)
  }
  while (at < lines.length) {
    const line = lines[at] ?? ''
    const heading = headingIn(line)
    if (!line.trim()) at++
    else if (heading) {
      blocks.push({ type: 'heading', ...heading })
      at++
    } else if (isLine(line)) {
      blocks.push({ type: 'line' })
      at++
    } else if (FENCE.test(line)) {
      at++
      const code = take((next) => !FENCE.test(next))
      at++
      blocks.push({ type: 'code', text: code.join('\n') })
    } else if (QUOTE.test(line)) {
      const quoted = take((next) => QUOTE.test(next)).map((one) => one.replace(QUOTE, ''))
      blocks.push({ type: 'quote', blocks: blocksOf(quoted, depth + 1) })
    } else if (isTable(line, lines[at + 1])) {
      const [header = '', , ...rows] = take(isRow)
      blocks.push({ type: 'table', header: cellsOf(header), rows: rows.map(cellsOf) })
    } else if (ITEM.test(line)) blocks.push(listFrom(take, depth))
    else {
      const first = at
      const said = take(
        (next, index) =>
          index === 0 || (next.trim() !== '' && !startsAnother(next, lines[first + index + 1])),
      )
      blocks.push({ type: 'paragraph', text: said.map((one) => one.trim()).join(' ') })
    }
  }
  return blocks
}

const startsAnother = (line: string, next?: string) =>
  [ITEM, FENCE, QUOTE].some((form) => form.test(line)) ||
  headingIn(line) !== null ||
  isLine(line) ||
  isTable(line, next)

function headingIn(line: string) {
  const [start, marks] = line.match(HEADING) ?? []
  if (start === undefined || !marks) return null
  const text = line.slice(start.length).trim()
  // It may be closed with the same signs that it is opened with, apart from what it says: «C#» keeps its own.
  let end = text.length
  while (text[end - 1] === '#') end--
  const isApart = end === 0 || /\s/.test(text[end - 1] ?? '')
  const title = isApart ? text.slice(0, end).trim() : text
  return title ? { level: marks.length, text: title } : null
}

/** «---», «* * *»: three or more of the same, and nothing else. */
function isLine(line: string) {
  if (!/^ {0,3}[-*_]/.test(line)) return false
  const marks = line.replace(/\s+/g, '')
  return marks.length >= 3 && marks === (marks[0] ?? '').repeat(marks.length)
}

function isRow(line: string) {
  const row = line.trim()
  return row.length > 1 && row.startsWith('|') && row.endsWith('|')
}
const isTable = (line: string, next = '') =>
  isRow(line) && isRow(next) && cellsOf(next).every((cell) => /^:?-{2,}:?$/.test(cell))
const cellsOf = (row: string) =>
  row
    .trim()
    .slice(1, -1)
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim())

function listFrom(take: (isIn: (line: string) => boolean) => string[], depth: number): Block {
  let margin: number | null = null
  let isEnded = false
  const all = take((line) => {
    if (isEnded) return false
    const item = line.match(ITEM)
    margin ??= item?.[1]?.length ?? 0
    // An empty line ends it, unless what comes next is still inside. Here one is enough to end it.
    if (!line.trim()) {
      isEnded = true
      return true
    }
    return item !== null || /^\s/.test(line) || !startsAnother(line)
  })
  const items: string[][] = []
  let start = 1
  let isOrdered = false
  for (const line of all) {
    const [mark = '', space = '', number] = line.match(ITEM) ?? []
    if (mark && space.length <= (margin ?? 0) + 1) {
      if (items.length === 0 && number) [isOrdered, start] = [true, Number(number)]
      items.push([line.slice(mark.length).trimStart()])
    } else items.at(-1)?.push(line.slice(Math.min((margin ?? 0) + 2, line.search(/\S|$/))))
  }
  return {
    type: 'list',
    isOrdered,
    start,
    items: items.map((item) => blocksOf(item, depth + 1)),
  }
}

export type Piece = { type: 'text' | 'strong' | 'emphasis' | 'code'; text: string }

const ESCAPED = /\\([\\`*_{}[\]()#+\-.!|~>])/g
const undo = (text: string) => text.replace(ESCAPED, '$1')
const IS_WORD = /[\p{L}\p{N}_]/u

/** A line, in pieces. Where a link leads stays as it is written: it can be read, and not pressed. */
export function piecesOf(text: string): Piece[] {
  const pieces: Piece[] = []
  const ticksAfter = ticksIn(text)
  const strongEndAfter = strongEndsIn(text)
  /** Up to where it has already been said. */
  let from = 0
  const add = (type: Piece['type'], start: number, end: number, next: number) => {
    const before = text.slice(from, start)
    if (before) pieces.push({ type: 'text', text: undo(before) })
    const content = text.slice(start + (next - end), end)
    pieces.push({ type, text: type === 'code' ? content : undo(content) })
    from = next
  }
  const signs = /[`*\\]/g
  for (let sign = signs.exec(text); sign; sign = signs.exec(text)) {
    const at = sign.index
    if (sign[0] === '\\') {
      // Whatever comes after it is only itself: an asterisk that has been escaped is an asterisk.
      signs.lastIndex = at + 2
      continue
    }
    if (sign[0] === '`') {
      let size = 1
      while (text[at + size] === '`') size++
      const end = ticksAfter(size, at + size)
      if (end !== null) add('code', at, end, end + size)
      signs.lastIndex = Math.max(from, at + size)
      continue
    }
    if (text[at + 1] === '*') {
      const end = /\S/.test(text[at + 2] ?? '') ? strongEndAfter(at + 3) : null
      if (end !== null) add('strong', at, end, end + 2)
      signs.lastIndex = Math.max(from, at + 2)
      continue
    }
    const end = text.indexOf('*', at + 1)
    if (end < 0) continue
    const isApart = !/[\\*]/.test(text[at - 1] ?? '') && !IS_WORD.test(text[at - 1] ?? '')
    const isClosed = /[^\s\\]/.test(text[end - 1] ?? '') && !IS_WORD.test(text[end + 1] ?? '')
    if (isApart && isClosed && end > at + 1 && /\S/.test(text[at + 1] ?? '')) {
      add('emphasis', at, end, end + 1)
      signs.lastIndex = from
    }
  }
  const rest = text.slice(from)
  if (rest) pieces.push({ type: 'text', text: undo(rest) })
  return pieces
}

/**
 * Where the next run of so many backticks is. It is always asked for further on, so what has been left behind is
 * never looked at again.
 */
function ticksIn(text: string) {
  const runs = new Map<number, { starts: number[]; next: number }>()
  for (const { 0: run, index } of text.matchAll(/`+/g)) {
    const same = runs.get(run.length)
    if (same) same.starts.push(index)
    else runs.set(run.length, { starts: [index], next: 0 })
  }
  return (size: number, after: number) => {
    const same = runs.get(size)
    if (!same) return null
    while ((same.starts[same.next] ?? after) < after) same.next++
    return same.starts[same.next] ?? null
  }
}

/** The same, of what can close a bold: «**» right after something that is not a space. */
function strongEndsIn(text: string) {
  let end = 0
  return (after: number) => {
    while (end >= 0 && (end < after || /[\s\\]/.test(text[end - 1] ?? ''))) {
      end = text.indexOf('**', end + 1)
    }
    return end < 0 ? null : end
  }
}

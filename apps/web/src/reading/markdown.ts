/**
 * The little Markdown that our documents have: titles, lists, tables, bold. It gives back data and never HTML, so
 * whatever somebody from outside writes is only ever text.
 */
export type Block =
  | { type: 'heading'; level: number; text: string }
  | { type: 'paragraph'; text: string }
  | { type: 'list'; isOrdered: boolean; start: number; items: Block[][] }
  | { type: 'table'; header: string[]; rows: string[][] }
  | { type: 'quote'; blocks: Block[] }
  | { type: 'code'; text: string }
  | { type: 'line' }

const HEADING = /^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/
const LINE = /^ {0,3}([-*_])\s*(?:\1\s*){2,}$/
const ITEM = /^( *)(?:[-*+]|(\d{1,9})[.)])\s+(.*)$/
const FENCE = /^ {0,3}(```|~~~)/
const QUOTE = /^ {0,3}> ?/
const ROW = /^\s*\|.*\|\s*$/
const UNDER_HEADER = /^\s*\|(?:\s*:?-{2,}:?\s*\|)+\s*$/

export function parseMarkdown(text: string): Block[] {
  return blocksOf(text.replace(/\r\n?/g, '\n').split('\n'))
}

function blocksOf(lines: readonly string[]): Block[] {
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
    const [, marks = '', title = ''] = line.match(HEADING) ?? []
    if (!line.trim()) at++
    else if (title) {
      blocks.push({ type: 'heading', level: marks.length, text: title })
      at++
    } else if (LINE.test(line)) {
      blocks.push({ type: 'line' })
      at++
    } else if (FENCE.test(line)) {
      at++
      const code = take((next) => !FENCE.test(next))
      at++
      blocks.push({ type: 'code', text: code.join('\n') })
    } else if (QUOTE.test(line)) {
      const quoted = take((next) => QUOTE.test(next))
      blocks.push({ type: 'quote', blocks: blocksOf(quoted.map((one) => one.replace(QUOTE, ''))) })
    } else if (ROW.test(line) && UNDER_HEADER.test(lines[at + 1] ?? '')) {
      const [header = '', , ...rows] = take((next) => ROW.test(next))
      blocks.push({ type: 'table', header: cellsOf(header), rows: rows.map(cellsOf) })
    } else if (ITEM.test(line)) blocks.push(listFrom(take))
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

const startsAnother = (line: string, next = '') =>
  [HEADING, LINE, FENCE, QUOTE, ITEM].some((form) => form.test(line)) ||
  (ROW.test(line) && UNDER_HEADER.test(next))

function listFrom(take: (isIn: (line: string) => boolean) => string[]): Block {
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
    const [, space = '', number, rest = ''] = line.match(ITEM) ?? []
    const isOwn = line.match(ITEM) !== null && space.length <= (margin ?? 0) + 1
    if (isOwn) {
      if (items.length === 0 && number) [isOrdered, start] = [true, Number(number)]
      items.push([rest])
    } else items.at(-1)?.push(line.slice(Math.min((margin ?? 0) + 2, line.search(/\S|$/))))
  }
  return { type: 'list', isOrdered, start, items: items.map(blocksOf) }
}

const cellsOf = (row: string) =>
  row
    .trim()
    .slice(1, -1)
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim())

export type Piece = { type: 'text' | 'strong' | 'emphasis' | 'code'; text: string }

const MARK = /(`+)(.+?)\1|\*\*(?=\S)(.+?\S|\S)\*\*|(?<![\\*\w])\*(?=[^\s*])([^*]*[^\s*\\])\*(?!\w)/g
const ESCAPED = /\\([\\`*_{}[\]()#+\-.!|~>])/g
const undo = (text: string) => text.replace(ESCAPED, '$1')

/** A line, in pieces. Where a link leads stays as it is written: it can be read, and not pressed. */
export function piecesOf(text: string): Piece[] {
  const pieces: Piece[] = []
  let from = 0
  const add = (type: Piece['type'], content: string) => {
    if (content) pieces.push({ type, text: type === 'code' ? content : undo(content) })
  }
  for (const found of text.matchAll(MARK)) {
    // An asterisk that has been escaped is an asterisk.
    if (text[found.index - 1] === '\\') continue
    add('text', text.slice(from, found.index))
    if (found[2]) add('code', found[2])
    else if (found[3]) add('strong', found[3])
    else add('emphasis', found[4] ?? '')
    from = found.index + found[0].length
  }
  add('text', text.slice(from))
  return pieces
}

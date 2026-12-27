import { ApiFailure } from '../../http/failure.ts'
import { toSearchable } from './words.ts'

export interface Passage {
  /** The part of the document it is in. The first one is 1. */
  part: number
  /** The titles it is under, for the search. */
  headings: string
  /** What goes before it when it is read alone: those titles and, inside a table, its header. */
  context: string
  /** Its piece of the document. One after another they are the whole text, letter by letter. */
  text: string
}
type Piece = Omit<Passage, 'part'>

/** A text ready to be kept: how long it is and its passages, with the words that they are found by. */
export interface SplitText {
  characters: number
  passages: (Passage & { position: number; words: string })[]
}

/** Far more than a document has. Each passage is a row, and somebody could make them by the million. */
const PASSAGES_MAX = 30_000

/** Everything that is slow about keeping a text, and nothing that needs the database. */
export function splitText(text: string, partMax: number): SplitText {
  const passages = toPassages(text, partMax)
  if (passages.length > PASSAGES_MAX) {
    throw new ApiFailure(
      'invalid',
      'Este documento tiene demasiados apartados. Divídelo y súbelo por partes.',
    )
  }
  return {
    characters: text.length,
    passages: passages.map((passage, position) => ({
      ...passage,
      position,
      headings: toSearchable(passage.headings),
      words: toSearchable(passage.context + passage.text),
    })),
  }
}

/** With its context it has to fit in an `excerpt` of `documents.search`. */
const PASSAGE_MAX = 1000
/** The other half, at least, is its own text. */
const CONTEXT_MAX = PASSAGE_MAX / 2
/** A longer line is a paragraph, whatever it starts with. A title goes next to all that it has under. */
export const TITLE_MAX = 150

/** Splits a text by its titles and, where a section is long, between paragraphs, items or rows. */
export function toPassages(text: string, partMax: number): Passage[] {
  const blocks = toBlocks(text)
  const [first, ...others] = blocks.filter(({ level }) => level === 1)
  // The title of the whole document goes next to every passage already. None has to repeat it.
  const own = others.length === 0 ? first : undefined
  const pieces: Piece[] = []
  let titles: Block[] = []
  let onlyTitles = false

  for (const [index, block] of blocks.entries()) {
    const isTitle = block.kind === 'title'
    const above = isTitle ? titles.filter(({ level }) => level < block.level) : titles
    if (isTitle) titles = [...above, block]
    const headings = titles
      .map(({ text }) => text.replace(/^\s*#+/, '').trim())
      .join('\n')
      .slice(-CONTEXT_MAX)
    const context = toContext(
      above.filter((title) => title !== own).map(({ text }) => text),
      block.header,
    )
    const open = () => {
      const piece = { headings, context, text: '' }
      pieces.push(piece)
      return piece
    }

    // The header of a table goes with its first row: alone it says nothing.
    const needs = block.text.length + (block.heads ? (blocks[index + 1]?.text.length ?? 0) : 0)
    let piece = pieces.at(-1)
    if (!piece || (!onlyTitles && (isTitle || needs > roomIn(piece)))) piece = open()
    piece.headings = headings
    for (let rest = block.text; rest; ) {
      const cut = cutAt(rest, roomIn(piece))
      piece.text += rest.slice(0, cut)
      rest = rest.slice(cut)
      if (rest) piece = open()
    }
    onlyTitles = isTitle && (onlyTitles || piece.text === block.text)
  }
  return inParts(pieces, partMax)
}

const roomIn = ({ context, text }: Piece) => PASSAGE_MAX - context.length - text.length

/** As much as fits: the titles and the header of the table or, if they are too long, one of the two. */
function toContext(titles: string[], header: string): string {
  const under = titles.map((title) => `${title.trim()}\n`).join('')
  return [under + header, header, under].find(({ length }) => length <= CONTEXT_MAX) ?? ''
}

/** Where to cut a text that does not fit: at the end of a line, or at least between two words. */
function cutAt(text: string, room: number): number {
  if (text.length <= room) return text.length
  const fits = text.slice(0, room)
  const at = Math.max(fits.lastIndexOf('\n'), fits.lastIndexOf(' ')) + 1
  if (at > room / 2) return at
  // Some characters take two places, and half of one is nothing.
  return /[\uD800-\uDBFF]$/.test(fits) ? room - 1 : room
}

/** A piece of text that is not cut unless it is too long. */
interface Block {
  kind: 'title' | 'row' | 'text'
  /** Of a title, from 1 to 6. */
  level: number
  text: string
  /** In a table, the header that explains this row. */
  header: string
  /** It is that header. */
  heads: boolean
}

const TITLE = /^ {0,3}(#{1,6})\s+(\S.*)/
export const ROW = /^\s*\|/
export const LINE_UNDER_HEADER = /^(?=.*-)\s*\|[\s:|-]*$/
export const ITEM = /^\s*(?:[-*+•]|\d{1,3}[.)])\s/
export const cellsOf = (line: string) =>
  line
    .split(/(?<!\\)\|/)
    .slice(1)
    .map((cell) => cell.trim())
const CODE = /^\s*(?:```|~~~)/

/** From 1 to 6, or 0 when the line is not a title. */
export function titleLevel(line: string): number {
  const [, marks = '', title = ''] = TITLE.exec(line) ?? []
  return title.trimEnd().length > TITLE_MAX ? 0 : marks.length
}

function toBlocks(text: string): Block[] {
  const blocks: Block[] = []
  let inCode = false
  let afterBlank = false
  for (const line of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const last = blocks.at(-1)
    const isBlank = !line.trim()
    const code = inCode || CODE.test(line)
    const level = code ? 0 : titleLevel(line)
    const kind = level > 0 ? 'title' : !code && ROW.test(line) ? 'row' : 'text'
    const sameTable = kind === 'row' && last?.kind === 'row' && !afterBlank
    const isLineUnder = sameTable && LINE_UNDER_HEADER.test(line) && !last.header && !last.heads
    const sameText = kind === 'text' && last?.kind === 'text' && !afterBlank && !ITEM.test(line)
    if (last && (inCode || isBlank || isLineUnder || sameText)) {
      last.text += line
      last.heads ||= isLineUnder
    } else {
      const header = sameTable ? (last.heads ? last.text : last.header) : ''
      blocks.push({ kind, level, text: line, header, heads: false })
    }
    if (CODE.test(line)) inCode = !inCode
    afterBlank = isBlank
  }
  return blocks
}

/** What is read of a part. Its first passage says where it is, unless there is no room to say it. */
export function toPart(passages: Pick<Passage, 'context' | 'text'>[], partMax: number): string {
  const text = passages.map((passage) => passage.text).join('')
  const context = passages[0]?.context ?? ''
  return context.length + text.length <= partMax ? context + text : text
}

/** Hands out the pieces in parts. What starts a line goes with the rest of that line. */
function inParts(pieces: Piece[], partMax: number): Passage[] {
  const lines: Piece[][] = []
  for (const [index, piece] of pieces.entries()) {
    if (pieces[index - 1]?.text.endsWith('\n') !== false) lines.push([piece])
    else lines.at(-1)?.push(piece)
  }
  const lengthOf = (some: Piece[]) => some.reduce((total, { text }) => total + text.length, 0)
  const parts: Piece[][] = []
  let used = Number.POSITIVE_INFINITY
  const put = (some: Piece[]) => {
    const length = lengthOf(some)
    if (used + length > partMax) {
      parts.push([])
      used = some[0]?.context.length ?? 0
    }
    parts.at(-1)?.push(...some)
    used += length
  }
  for (const line of lines) {
    if (lengthOf(line) <= partMax) put(line)
    else for (const piece of line) put([piece])
  }
  return parts.flatMap((some, index) => some.map((piece) => ({ part: index + 1, ...piece })))
}

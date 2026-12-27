import { hasPrice } from './amounts.ts'
import { LINE_UNDER_HEADER } from './passages.ts'
import { both, isAboutOthers, speaksOfVat, type Told, toTold, vatOf } from './vat.ts'

const { raw } = String

/** A note at the foot of a page: «* IVA no incluido», «(1) Con instalación». */
interface Note {
  /** What it says of a price with its mark. It is there to be read first, so only what is plain passes. */
  ofPrice: Told | null
  /** Next to the name of what is sold it may be about its colour. */
  ofName: Told | null
}
/** By their mark, and only those of some prices: «620 €*», «Seguro (1): 15 €». */
export type Notes = Map<string, Note>

const A_MARK = raw`[([]?((?:\\?\*){1,3}|[¹²³⁴⁵⁶⁷⁸⁹†‡]|(?<=[([])\d(?=[)\]]))[)\]]?`
const NOTE = new RegExp(raw`^\s*(?:[-•]\s+)?${A_MARK}\s*(?=[^\s\d*])`, 'u')
const AFTER_PRICE = new RegExp(raw`^\s?${A_MARK}(?=[\s|,.;:]|$)`, 'u')
const IN_LINE = new RegExp(raw`(?<=[\p{L}\d€)]\s?)${A_MARK}(?=[\s|,.;:]|$)`, 'gu')

const markIn = (found: RegExpExecArray | null) => found?.[1]?.replaceAll('\\', '') ?? null
const marksIn = (text: string) => Array.from(text.matchAll(IN_LINE), (found) => markIn(found) ?? '')
export const markOfNote = (line: string) => markIn(NOTE.exec(line))
export const markAfter = (after: string) => markIn(AFTER_PRICE.exec(after))

export function readNotes(lines: string[]): Notes {
  const written = new Map<string, string[]>()
  for (const line of lines) {
    const mark = hasPrice(line) ? null : markOfNote(line)
    if (!mark) continue
    const others = written.get(mark)
    if (others) others.push(line)
    else written.set(mark, [line])
  }
  const notes: Notes = new Map()
  if (written.size === 0) return notes
  for (const [index, line] of lines.entries()) {
    if (!hasPrice(line) || LINE_UNDER_HEADER.test(lines[index + 1] ?? '')) continue
    for (const mark of marksIn(line)) {
      const found = written.get(mark)
      if (found && !notes.has(mark)) notes.set(mark, toNote(found))
    }
  }
  return notes
}

function toNote(lines: string[]): Note {
  const ofPrice = lines
    .map((line) => {
      const said = line.replace(NOTE, '')
      return toTold(vatOf(said) ?? (isAboutOthers(said) ? null : 'unclear'), line)
    })
    .reduce(both, null)
  return { ofPrice, ofName: lines.some(speaksOfVat) ? ofPrice : null }
}

/** What they say of whatever a text names, wherever its marks are. */
export const ofNames = (text: string, notes: Notes) =>
  notes.size === 0
    ? null
    : marksIn(text)
        .map((mark) => notes.get(mark)?.ofName ?? null)
        .reduce(both, null)

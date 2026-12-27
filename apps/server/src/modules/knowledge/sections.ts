import { hasPrice } from './amounts.ts'
import { markOfNote, type Notes } from './notes.ts'
import { cellsOf, ITEM, LINE_UNDER_HEADER, ROW, titleLevel } from './passages.ts'
import { AROUND, around } from './quote.ts'
import { sentencesOf, WORD } from './sentences.ts'
import { both, REFERS, speaksOfVat, type Told, toTold, vatOf } from './vat.ts'

/** What a price inherits from the titles it is under, when it says nothing itself. */
export interface Context {
  isAboutCosts: boolean
  hasVat: boolean
  doubt: string | null
}
/**
 * A title and all that it has under it, up to the next one like it. The first is the whole document. So
 * is a line like «Para empresas (sin IVA):», only for the prices that come right after it.
 */
interface Section {
  level: number
  above: Section | null
  /** What it says of the VAT of all its prices, and not only of the one next to it. */
  says: Told | null
  /** The same in a line on top of some of them, which is what the rest have when nobody says it better. */
  saysOnTop: Told | null
  /** There, or under its own titles. Without any, what it says is for the rest: «Notas». */
  hasPrices: boolean
  /** Its title says «sin IVA». Without prices under it, that is only what it is going to talk about. */
  isTopic: boolean
  /** Its title says that something has been added to them: «Particulares». */
  hint: string | null
  isAboutCosts: boolean
}
/** Under the six levels of Markdown. */
const ON_TOP = 7

/** For the number of a line, what the prices in it inherit. */
export function readSections(
  title: string,
  lines: string[],
  notes: Notes,
): (index: number) => Context {
  const sections: Section[] = []
  const sectionOf: Section[] = []
  /** The first thing that is said only of one price. */
  let ofOne: string | null = null
  const open = (level: number, name: string): Section => {
    let above = sections.at(-1) ?? null
    while (above && above.level >= level) above = above.above
    const isTitle = level < ON_TOP
    const section = {
      level,
      above,
      says: null,
      saysOnTop: null,
      hasPrices: false,
      isTopic: false,
      hint: (isTitle || isShort(name)) && FOR_ANYBODY.test(name) ? around(name, 0) : null,
      isAboutCosts: above?.isAboutCosts || ((isTitle || isName(name)) && COSTS.test(name)),
    }
    sections.push(section)
    return section
  }
  /** What a line says of more than one price. */
  const listen = (line: string, as: 'name' | 'sentence'): Told | null => {
    let told: Told | null = null
    const mark = markOfNote(line)
    // It is only about «620 €*». With «Precio*», or with its mark nowhere, it is about all.
    if (mark && notes.has(mark)) return null
    for (const { text, hasAmount } of speaksOfVat(line) ? sentencesOf(line) : []) {
      const said = vatOf(text, { as }) ?? (REFERS.test(text) ? 'unclear' : null)
      // A name alone, like the title of a clause, says nothing.
      if (!said || said === 'tax') continue
      if (hasAmount) ofOne ??= around(text, 0)
      else told = both(told, toTold(mark && !mark.startsWith('*') ? 'unclear' : said, text))
    }
    return told
  }

  let chapter = open(0, title)
  chapter.says = listen(title, 'name')
  let section = chapter
  /** Those on top of some prices, with what they say when they are only one more sentence. */
  const onTop = new Map<Section, Told | null>()
  for (const [index, line] of lines.entries()) {
    const level = titleLevel(line)
    const isRow = ROW.test(line)
    if (level > 0) {
      section = chapter = open(level, line)
      chapter.says = listen(line, 'name')
      chapter.isTopic = chapter.says?.vat === 'without'
    } else if (isRow || hasPrice(line) || ITEM.test(line) || !WORD.test(line)) {
      const said = listen(isRow ? ofAllRows(line, lines[index + 1]) : line, 'sentence')
      chapter.says = both(chapter.says, said)
    } else {
      section = chapter
      if (speaksOfVat(line) || (isShort(line) && (COSTS.test(line) || FOR_ANYBODY.test(line)))) {
        section = open(ON_TOP, line)
        const said = listen(line, 'sentence')
        section.says = said?.vat === 'unclear' && isName(line) ? listen(line, 'name') : said
        onTop.set(section, said)
      }
    }
    sectionOf.push(section)
    for (let one: Section | null = hasPrice(line) ? section : null; one && !one.hasPrices; ) {
      one.hasPrices = true
      one = one.above
    }
  }
  for (const [{ above, says, hasPrices }, said] of onTop) {
    if (!above) continue
    if (!hasPrices) above.says = both(above.says, said)
    else if (says?.vat === said?.vat) above.saysOnTop = both(above.saysOnTop, said)
  }
  const judge = judgeOf(sections, ofOne)
  const contexts = new Map(sections.map((section) => [section, judge(section)]))
  return (index) => contexts.get(sectionOf[index] ?? chapter) ?? judge(chapter)
}

/** «Para empresas (sin IVA):» is the name of what comes under it, like a title. */
const isName = (line: string) => /[:)][*_»"]{0,4}\s*$/.test(line.slice(-AROUND))
/** So may be «PARTICULARES», and not «Abierto al público de 9 a 14.» */
const isShort = (line: string) => isName(line) || (line.length <= 40 && !/[.,;]\s*$/.test(line))
/** What a thing costs the house. A whole section is about it when its title says so. */
export const COSTS =
  /\bcost[eo]s?\b|\bnos (?:cuesta|sale|cobra|vale)|\bcompra(?:s|r|n|mos|d[oa]s?)?\b|\badquisici|\bproveedor|\bfabricante|\bdistribuidor(?!\s+(?:de\s+(?:\d|aire|agua|gas)|hidr))|\bpvd\b|\bm[aá]rg[ei]n/i
/** Whoever sells to somebody who is not a company gives the price with everything. */
const FOR_ANYBODY = /\bparticulares\b|\bp[uú]blico\b|\bp\.?v\.?p\b|\bprecios? final|\bconsumidor/i

/** What a row says of all the rest. A header speaks for its column, and a row with a number for itself. */
function ofAllRows(row: string, next = ''): string {
  const cells = cellsOf(row).filter(Boolean)
  if (cells.length > 1) {
    if (LINE_UNDER_HEADER.test(next)) return ''
    if (/\d/.test(row.replace(/\d{1,3}(?:[.,]\d{1,3})?\s?%/g, ''))) return ''
  }
  return cells.join(' · ')
}

/**
 * What the prices of a section inherit. The closest title that says something is the one that knows. If
 * there is none, the sections without prices, which speak for the rest. And it is only sure of it when
 * these do not say otherwise.
 */
function judgeOf(sections: Section[], ofOne: string | null) {
  const saidIn = ({ level, above, says, saysOnTop }: Section) =>
    level < ON_TOP ? both(says, saysOnTop) : says && both(says, above?.says ?? null)
  const inNotes = sections
    .filter(({ level, hasPrices, isTopic }) => level < ON_TOP && !hasPrices && !isTopic)
    .map(saidIn)
    .reduce(both, null)
  const elsewhere = sections.find(({ says }) => says)?.says?.quote
  const doubt = (what: string) => ({ hasVat: false, doubt: what })
  const nobody = elsewhere
    ? `dice «${elsewhere}», pero en otro apartado`
    : ofOne
      ? `solo dice «${ofOne}»`
      : 'no dice si sus precios llevan IVA'

  return (section: Section): Context => {
    const { isAboutCosts } = section
    let from: Section | null = section
    let { hint } = section
    while (from && !saidIn(from)) {
      from = from.above
      hint ??= from?.hint ?? null
    }
    const said = both(from && saidIn(from), inNotes)
    if (!said) return { isAboutCosts, ...doubt(nobody) }
    if (said.vat === 'unclear') return { isAboutCosts, ...doubt(`dice «${said.quote}»`) }
    if (said.vat === 'without' && hint && from !== section) {
      return { isAboutCosts, ...doubt(`dice «${hint}»`) }
    }
    return { isAboutCosts, hasVat: said.vat === 'with', doubt: null }
  }
}

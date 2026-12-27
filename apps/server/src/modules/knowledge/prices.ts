import { type Amount, amountsIn, toCents } from './amounts.ts'
import { markAfter, type Notes, ofNames, readNotes } from './notes.ts'
import { cellsOf, LINE_UNDER_HEADER, ROW } from './passages.ts'
import { AROUND, around } from './quote.ts'
import { COSTS, type Context, readSections } from './sections.ts'
import { sentencesOf, unwrap, WORD } from './sentences.ts'
import {
  both,
  mentionsVat,
  speaksOfVat,
  type Told,
  together,
  toTold,
  type Vat,
  vatOf,
} from './vat.ts'

// Agents copy the prices of an offer from a document, and code makes sure that they are there. Nobody
// writes prices in just one way, so this only takes the ones that can be read in one. A price that is
// not understood turns a line down and somebody has a look at it. One that is misunderstood gets sold.

/** A clear amount of a document, with what the document says of it. */
export interface Price {
  cents: bigint
  /** Its row or its sentence, which is how somebody recognises it. */
  source: string
  /** Why it cannot be in an offer, after the words «pero ahí». Null when it can. */
  unfit: string | null
  /** Why its VAT needs somebody to look, after the name of the document. Null when it is clear. */
  doubt: string | null
}

const noteOf = ({ mark }: Said, notes: Notes) => notes.get(mark ?? '')?.ofPrice ?? null

const NOT_FOR_SALE = 'no es un precio de venta, o no está claro que lo sea'
export const HAS_VAT = 'ya lleva el IVA'

/** All the clear amounts of a document in their order, the ones that are of no use too. */
export function* readPrices({ title, text }: { title: string; text: string }): Generator<Price> {
  const lines = unwrap(text.split('\n'))
  const notes = readNotes(lines)
  const contextOf = readSections(title, lines, notes)
  let columns: Column[] | null = null
  for (const [index, line] of lines.entries()) {
    const under = contextOf(index)
    if (!ROW.test(line)) {
      columns = null
      for (const { text, from } of sentencesOf(line)) {
        const noted = ofNames(text, notes)
        for (const said of saidOf(text, amountsIn(text))) {
          const source = around(line, from + said.at)
          const own = both(toTold(said.vat, source), noteOf(said, notes))
          yield toPrice(said, source, both(own, noted), under)
        }
      }
      continue
    }
    const cells = cellsOf(line)
    if (!columns) {
      const isHeader = LINE_UNDER_HEADER.test(lines[index + 1] ?? '')
      columns = isHeader ? toColumns(cells) : []
      if (isHeader) continue
    }
    yield* inRow(cells, columns, under, notes)
  }
}

/** Where somebody speaks of costs, only this makes sure that an amount is not one of them. */
const SOLD = /\bventas?\b|\bvend|\bpvp\b|\bclientes?\b/i
/** More money that nobody is asked for a thing: what is taken off, what is kept, what it was before. */
const NOT_SALE =
  /\bdescuent|\bdescont(?!amin)|\bdto\b|\brebaj|\bbonific|(?<!contra )\breembols|\brappel|\bbeneficio|\bcomisi[oó]n|\bfianza|\banticipo|\bpenaliza|\bmulta|\bregala|\beran?\b|\bcostaba|\bprecios? anterior/i
/** Right before an amount: something starts or ends there, or it is only more or less that much. */
const LIMIT =
  /\b(?:a partir de|desde|hasta|m[aá]s de|menos de|superior(?:es)? a|inferior(?:es)? a|por encima de|por debajo de|mayor(?:es)? (?:de|que|a)|menor(?:es)? (?:de|que|a)|super[ae]n?|unos|casi|sobre|cerca de|alrededor de|aprox\w*\.?|ahorr\w*(?: de| hasta)?|antes(?: a| por)?|(?:se[nñ]al|dep[oó]sito)(?: de)?|(?:m[ií]nimo|m[aá]ximo|total)(?: de)?)[\s:]+(?:los\s+|solo\s+|s[oó]lo\s+)?$/i
/** And right after it: «500 € como mínimo», «50 € de ahorro». */
const LIMIT_AFTER =
  /^\s*(?:(?:como|de|en)\s)?\s*(?:m[ií]nim|m[aá]xim|total\b|menos\b|ahorro|regalo)/i
/** The name of a sum or of a limit. Not the one of a thing: «limpieza total de filtros». */
const SUM_OR_LIMIT =
  /(?:^|[.:;,(])\s*(?:(?:el|la|un|una)\s+)?(?:(?:precio|importe|suma|pedido|factura|facturaci[oó]n|consumo|cargo|gasto|presupuesto|obra)\s+)?(?:(?:sub)?total(?:es)?|m[ií]nim[oa]s?|m[aá]xim[oa]s?)(?!\p{L})/iu
/** A price for whoever takes that many. A measure is only a description. */
const FROM_SO_MANY =
  /\b(?:a partir de|(?:desde|m[aá]s de)(?=\s+\d))\b(?!\s*[\d.,]{1,9}\s*(?:m[²2³3]?|cm|mm|k?w|l|km|metros|litros)(?![\p{L}\d]))/iu

/** Whether what goes before a price, a few words or a cell, can be the name of what is sold. */
const isForSale = (before: string) =>
  ![COSTS, NOT_SALE, FROM_SO_MANY].some((words) => words.test(before)) &&
  // With another number in between, it is of that one: «máxima potencia 5 kW».
  !SUM_OR_LIMIT.test(before.split(/\d/).at(-1) ?? '') &&
  !LIMIT.test(`${before} `)

interface Said {
  cents: bigint
  at: number
  /** Whether it is what something is sold for. */
  isSale: boolean
  /** What is said there of its VAT. Null when nothing is. */
  vat: Vat | null
  /** Of a note: «620 €*». */
  mark: string | null
}

/** What a sentence or a cell says of each of its clear amounts. One by one: there can be thousands. */
function* saidOf(text: string, amounts: Amount[]): Generator<Said> {
  if (amounts.length === 0) return
  const hasCosts = COSTS.test(text)
  const isAboutVat = speaksOfVat(text)
  // With no words of its own, as in «fianza: 300 € o 400 €», an amount is what the last one was.
  let isNamedForSale = true
  let isSold = false
  let heading: Vat | null = null
  for (const [index, { cents, at, end }] of amounts.entries()) {
    const before = text.slice(amounts[index - 1]?.end ?? 0, at)
    const after = text.slice(end, amounts[index + 1]?.at)
    const beside = besideOf(after)
    const isLast = index === amounts.length - 1
    if (WORD.test(before)) {
      isNamedForSale = isForSale(before)
      isSold = SOLD.test(before)
    }
    const isSale =
      isNamedForSale &&
      (!hasCosts || isSold || SOLD.test(beside)) &&
      ![COSTS, NOT_SALE, LIMIT_AFTER].some((words) => words.test(beside)) &&
      !FROM_SO_MANY.test(isLast ? after : beside)

    let vat: Vat | null = null
    if (isAboutVat) {
      const name = nameOf(before)
      const own = index === 0 ? vatOf(before, { as: 'name', plus: 'unclear' }) : vatOfNext(before)
      // «Sin IVA: split 620 €, cassette 1.980 €» is of both. «Precio sin IVA: 620 €», only of that one.
      if (index === 0 && !mentionsVat(name)) heading = own
      const closest = together([own, vatAfter(isLast ? after : beside)])
      vat = closest ?? (WORD.test(name) ? heading : null) ?? 'unclear'
    }
    if (cents !== null) yield { cents, at, isSale, vat, mark: markAfter(after) }
  }
}

/** What touches an amount: «split» in «sin IVA: split 620 €». It is never as long as this. */
const nameOf = (before: string) =>
  before
    .slice(-2 * AROUND)
    .replace(/[\s:(]+$/, '')
    .split(/[;:()]|,(?!\d)/)
    .at(-1) ?? ''

/** What goes between two amounts is of the next one when it is its name, or when it adds the VAT up. */
function vatOfNext(before: string): Vat | null {
  const name = nameOf(before)
  // «750,20 € con IVA (620 € sin él)»: what touches the last one is still about it.
  const isOfLast = !WORD.test(name) || before.trim().startsWith(name.trim())
  if (!isOfLast) return vatOf(name, { as: 'name', plus: 'with' })
  if (vatOf(before, { as: 'name', plus: 'with' }) !== 'with') return null
  return vatOf(before, { as: 'name' }) === 'without' ? 'with' : 'unclear'
}

/** «620 € el split de pared, sin IVA»: the words that touch the amount only say what it is. */
function vatAfter(after: string): Vat | null {
  const [touching = ''] = /^[^,;:()]*/.exec(after) ?? []
  const vat = vatOf(mentionsVat(touching) ? after : after.slice(touching.length), { as: 'after' })
  // «130,20 € de IVA» is the VAT. «620 €, IVA 21 %» is not, and does not say if it is inside.
  return vat === 'tax' && !/^\s*del?\s/i.test(after) ? 'unclear' : vat
}

/** Right after an amount: «de coste», «(IVA incluido)». In «620 € (coste: 410 €)» it is of the next one. */
function besideOf(after: string): string {
  const [, inside, next] = /^\s*(?:\(([^()]*)\)|([^,;:()]*))/.exec(after) ?? []
  return inside ?? next ?? ''
}

function toPrice(
  { cents, isSale }: Said,
  source: string,
  told: Told | null,
  under: Context,
): Price {
  const isFit = isSale && told?.vat !== 'tax' && !under.isAboutCosts
  const hasVat = told ? told.vat === 'with' : under.hasVat
  const unclear = told?.vat === 'unclear' ? `dice «${told.quote}»` : null
  return {
    cents,
    source,
    unfit: isFit ? (hasVat ? HAS_VAT : null) : NOT_FOR_SALE,
    doubt: told ? unclear : under.doubt,
  }
}

interface Column {
  name: string
  /** A number under it is euros, even if it does not say so. */
  isPrice: boolean
  isSale: boolean
  vat: Vat | null
  /** «Precio + IVA» is a price without it, unless there is another one: then it may be the sum. */
  vatBesideOthers: Vat | null
}

/** What the header of a column has to say for a number to be a price without its currency. */
const PRICE = /precio|\bpvp\b|importe|€|\beuros?\b/i
/** Money that is not in euros, or that is not exact. */
const NOT_A_PRICE =
  /\bmil(?:es|lones)?\b|[$£]|\busd\b|\bdesde\b|\bhasta\b|\ba partir de\b|\bantes\b(?!\s+(?:del?\s+)?(?:iva|i\.|impuestos))/i
const YEAR = /\b20\d\d\b/

function toColumns(header: string[]): Column[] {
  const years = header.map((name) => Number(YEAR.exec(name)?.[0] ?? 0))
  const newest = years.reduce((last, year) => Math.max(last, year), 0)
  return header.map((name, at) => {
    const vat = vatOf(name, { as: 'name' })
    const vatBesideOthers = vatOf(name, { as: 'name', plus: 'unclear' })
    const isRate = name.includes('%') && !vat
    // Two price lists side by side are the old one and the new one.
    const isOld = (years[at] ?? 0) > 0 && (years[at] ?? 0) < newest
    const isSale = ![COSTS, NOT_SALE, NOT_A_PRICE, SUM_OR_LIMIT].some((words) => words.test(name))
    return {
      name,
      isPrice: PRICE.test(name),
      isSale: isSale && !isRate && !isOld,
      vat,
      vatBesideOthers,
    }
  })
}

const NO_COLUMN: Column = {
  name: '',
  isPrice: false,
  isSale: true,
  vat: null,
  vatBesideOthers: null,
}

function* inRow(
  cells: string[],
  columns: Column[],
  under: Context,
  notes: Notes,
): Generator<Price> {
  const amounts = cells.map((cell, at) => amountsInCell(cell, columns[at] ?? NO_COLUMN))
  if (amounts.every(({ length }) => length === 0)) return
  /** The cells that are words, and not another amount. */
  const words = cells.map((cell, at) => (amounts[at]?.length === 0 ? cell : ''))
  // The other amounts do not help to recognise it, and may be nobody else's business.
  const label = around(
    words
      .filter((cell, at) => cell && !/[€%]/.test(cell) && columns[at]?.isSale !== false)
      .join(' · '),
    0,
    2 * AROUND,
  )
  const noted = ofNames(words.join(' · '), notes)
  const inWords = ofWords(words, columns).reduce<Told | null>(both, noted)
  const isOneOfMany = amounts.filter(({ length }) => length > 0).length > 1
  // What goes before a price says what it is. So does the name of the row, wherever it is.
  let isNamedForSale = isForSale(words.find((cell) => WORD.test(cell)) ?? '')
  for (const [at, cell] of cells.entries()) {
    if (words[at]) isNamedForSale &&= isForSale(cell)
    const inCell = amounts[at] ?? []
    if (inCell.length === 0) continue
    const column = columns[at] ?? NO_COLUMN
    const priced = around(column.name ? `${column.name}: ${cell}` : cell, 0)
    const source = [label, priced].filter(Boolean).join(' · ')
    // «Precio» and «Precio final», side by side, say that one of them has something more.
    const hint = isOneOfMany && HAS_MORE.test(column.name) ? 'unclear' : null
    const inHeader = toTold(isOneOfMany ? column.vatBesideOthers : column.vat, column.name)
    for (const said of saidOf(cell, inCell)) {
      const isSale = said.isSale && column.isSale && isNamedForSale
      const own = both(toTold(said.vat, cell), noteOf(said, notes))
      const told = both(both(own, inHeader), inWords)
      yield toPrice({ ...said, isSale }, source, told ?? toTold(hint, column.name), under)
    }
  }
}

const HAS_MORE =
  /\bfinal|\bbrut|\bparticular|\bp[uú]blico|\bp\.?v\.?p\b|\btienda|\bclient|\bconsumidor/i
const YES_OR_NO = /^(?:(s[ií]|x|✓|✔)|no)(?!\p{L})/iu

/** What a row says of its prices with words: its name, a note, or the answer to a header. */
function ofWords(words: string[], columns: Column[]): Told[] {
  const name = words.findIndex((cell) => WORD.test(cell))
  return words.flatMap((cell, at): Told[] => {
    if (!cell) return []
    const { name: header, vat: asked } = columns[at] ?? NO_COLUMN
    const own = vatOf(cell)
    // «IVA» is what the row is when it is its name. In a note, or in a column with its rate, it says nothing.
    const quote = around(own ? cell : `${header}: ${cell}`, 0)
    if (own) return own === 'tax' && at !== name ? [] : [{ vat: own, quote }]
    if (!asked) return []
    if (asked === 'tax' && INSIDE_OR_NOT.test(cell))
      return [{ vat: vatOf(quote) ?? 'unclear', quote }]
    const [answer, yes] = YES_OR_NO.exec(cell) ?? []
    if (!answer) return []
    const no = OPPOSITE[asked] ?? 'unclear'
    return [{ vat: yes && no !== 'unclear' ? asked : no, quote }]
  })
}

/** Under «IVA», a cell that is not only the rate. */
const INSIDE_OR_NOT = /\b(?:inc|excl|aparte)/i
const OPPOSITE: Partial<Record<Vat, Vat>> = { with: 'without', without: 'with' }

/** A cell with a number and nothing else, except perhaps its currency. */
const ONLY_NUMBER = /^(€|eur)?\s?(\d[\d.,\s]{0,24}?)\s?(€|eur(?:os?)?)?$/i

function amountsInCell(cell: string, { isPrice }: Column): Amount[] {
  const [, before, number, after] = ONLY_NUMBER.exec(cell) ?? []
  if (!number || !(before || after || isPrice)) return amountsIn(cell)
  // Alone in its cell, a number with spaces is only one number: 12 345,50.
  const cents = toCents(number.replace(/\s(?=\d{3}\b)/g, '.'))
  return [{ written: cell, cents, at: 0, end: cell.length }]
}

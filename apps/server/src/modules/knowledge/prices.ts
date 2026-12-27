import { LINE_UNDER_HEADER, ROW, titleLevel } from './passages.ts'
import { mentionsVat, type Vat, vatOf } from './vat.ts'

// Agents copy the prices of an offer from a document, and code makes sure that they are there. Nobody
// writes prices in just one way, so this only takes the ones that can be read in one. A price that is
// not understood turns a line down and somebody has a look at it. One that is misunderstood gets sold.

/** Euros that a text mentions. Without cents when it is not clear how many, or they are not a price. */
export interface Amount {
  written: string
  cents: bigint | null
  /** Where it starts and where it ends. */
  at: number
  end: number
}

const AMOUNT =
  /(\d[\d.,\s]{0,24})(?:[-–—]{1,2}\s?)?(?:€|eur(?:os?)?\b)|(?:€|\beur(?:os)?)\s?(\d[\d.,\s]{0,24})/gi
/** Glued to a number, it makes it something else: a code, a minus, an «about», half a number. */
const GLUED = /[\p{L}\d.,'’~≈−–—-]$/u
/** The two ends of a range: «entre 600 y 900 €», «de 600 € a 900 €», «600 - 900 €». */
const RANGE_BEFORE =
  /\d\s*(?:€|euros?)?\s*(?:[-–—]|a|hasta)\s*$|\bentre\s+(?:[\d.,]+\s*(?:€|euros?)?\s*y\s+)?$/i
const RANGE_AFTER = /^\s*(?:[-–—]|a|hasta)\s*(?:€\s*)?\d/i
/** How far to look for those. */
const BESIDE = 24

export const amountsIn = (text: string): Amount[] =>
  Array.from(text.matchAll(AMOUNT), (match) => {
    const { 0: written, 1: number, 2: afterSign, index: at } = match
    const end = at + written.length
    const before = text.slice(Math.max(0, at - BESIDE), at)
    const isPrice =
      !GLUED.test(before) &&
      !RANGE_BEFORE.test(before) &&
      !RANGE_AFTER.test(text.slice(end, end + BESIDE))
    // «500,-» is five hundred, and after the sign the number may be the end of its sentence.
    const digits = (number ?? afterSign ?? '').replace(/[.,\s]+$/, '')
    return { written: written.trim(), cents: isPrice ? toCents(digits) : null, at, end }
  })

/** 620 · 620,5 · 620.50 · 1120,00 · 1.120,50. The rest could be read in two ways, like 1,120. */
function toCents(number: string): bigint | null {
  const hasThousands = /^[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/.test(number)
  const [, euros, cents = ''] =
    /^(\d{1,9})(?:[.,](\d{1,2}))?$/.exec(hasThousands ? number.replaceAll('.', '') : number) ?? []
  return euros === undefined ? null : BigInt(euros + cents.padEnd(2, '0'))
}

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

const NOT_FOR_SALE = 'no es un precio de venta, o no está claro que lo sea'
const HAS_VAT = 'lleva el IVA, o no está claro que no lo lleve'

/** All the clear amounts of a document in their order, the ones that are of no use too. */
export function* readPrices({ title, text }: { title: string; text: string }): Generator<Price> {
  const lines = text.split('\n')
  const sections = readSections(title, lines)
  let next = 0
  let under = sections[next++]
  let columns: Column[] | null = null
  for (const [index, line] of lines.entries()) {
    if (titleLevel(line) > 0) under = sections[next++]
    if (!under) return
    if (!ROW.test(line)) {
      columns = null
      for (const { text, from } of sentencesOf(line)) {
        for (const { cents, at, isSale, isWithout } of saidOf(text, amountsIn(text))) {
          yield toPrice(cents, around(line, from + at), isSale, isWithout, under)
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
    yield* inRow(cells, columns, under)
  }
}

/** What a price inherits from the titles it is under, when it says nothing itself. */
interface Context {
  isAboutCosts: boolean
  isWithout: boolean
  doubt: string | null
}
/** A title and all that it has under it, up to the next one like it. The first is the whole document. */
interface Section {
  level: number
  above: Section | null
  /** What it says of the VAT of all its prices, and not only of the one next to it. */
  says: Set<Vat>
  isAboutCosts: boolean
}

function readSections(title: string, lines: string[]): Context[] {
  const sections: Section[] = []
  /** The first sentence that says each thing. */
  const quotes = new Map<Vat, string>()
  const open = (level: number, name: string) => {
    let above = sections.at(-1) ?? null
    while (above && above.level >= level) above = above.above
    const isAboutCosts = above?.isAboutCosts || COSTS.test(name)
    const section = { level, above, says: new Set<Vat>(), isAboutCosts }
    sections.push(section)
    return section
  }
  let section = open(0, title)
  const listen = (line: string) => {
    for (const { text } of sentencesOf(line)) {
      for (const vat of ofAllPrices(text)) {
        section.says.add(vat)
        if (!quotes.has(vat)) quotes.set(vat, around(text, 0))
      }
    }
  }
  listen(title)
  for (const [index, line] of lines.entries()) {
    const level = titleLevel(line)
    if (level > 0) section = open(level, line)
    if (mentionsVat(line)) listen(ROW.test(line) ? ofAllRows(line, lines[index + 1]) : line)
  }
  return sections.map((section) => ({
    isAboutCosts: section.isAboutCosts,
    ...vatUnder(section, quotes),
  }))
}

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
 * What a sentence says of all the prices around it. That one of them is without VAT says nothing of the
 * others. That it has it, on the contrary, casts a doubt on all of them.
 */
function ofAllPrices(sentence: string): Vat[] {
  const vat = vatOf(sentence)
  if (!vat) return []
  if (amountsIn(sentence).length > 0) return vat === 'with' || vat === 'both' ? ['with'] : []
  return vat === 'both' ? ['without', 'with'] : [vat]
}

/** The closest section that says something is the one that knows. If none does, any other one. */
function vatUnder(section: Section, quotes: Map<Vat, string>) {
  const against = quotes.get('with')
  const without = { isWithout: true, doubt: against ? `dice «${against}»` : null }
  const inside = { isWithout: false, doubt: null }
  for (let one: Section | null = section; one; one = one.above) {
    if (one.says.has('without')) return without
    if (one.says.has('with')) return inside
  }
  if (quotes.has('without')) return without
  if (against) return inside
  const unclear = quotes.get('unclear')
  return {
    isWithout: true,
    doubt: unclear ? `dice «${unclear}»` : 'no dice si sus precios llevan IVA',
  }
}

/** What a thing costs the house. A whole section is about it when its title says so. */
const COSTS =
  /\bcost[eo]s?\b|\bnos (?:cuesta|sale|cobra|vale)|\bcompra(?:s|r|n|mos|d[oa]s?)?\b|\badquisici|\bproveedor|\bdistribuidor|\bpvd\b|\bm[aá]rg[ei]n/i
/** Where somebody speaks of costs, only this makes sure that an amount is not one of them. */
const SOLD = /\bventas?\b|\bvend|\bpvp\b|\bclientes?\b/i
/** More money that nobody is asked for a thing: what is taken off, what is kept, what it was before. */
const NOT_SALE =
  /\bdescuent|\bdescont(?!amin)|\bdto\b|\brebaj|\bbonific|(?<!contra )\breembols|\brappel|\bbeneficio|\bcomisi[oó]n|\bfianza|\banticipo|\bpenaliza|\bmulta|\bregala|\beran?\b|\bcostaba|\bprecios? anterior/i
/** Right before an amount: something starts or ends there, or it is only more or less that much. */
const LIMIT =
  /\b(?:a partir de|desde|hasta|m[aá]s de|menos de|superior(?:es)? a|inferior(?:es)? a|por encima de|por debajo de|mayor(?:es)? (?:de|que|a)|menor(?:es)? (?:de|que|a)|super[ae]n?|unos|casi|sobre|cerca de|alrededor de|aprox\w*\.?|ahorr\w*(?: de| hasta)?|antes(?: a| por)?|(?:m[ií]nimo|m[aá]ximo|total)(?: de)?)[\s:]+(?:los\s+|solo\s+|s[oó]lo\s+)?$/i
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
  /** Whether it is without VAT. Null when there it does not speak of it. */
  isWithout: boolean | null
}

/** What a sentence or a cell says of each of its clear amounts. One by one: there can be thousands. */
function* saidOf(text: string, amounts: Amount[]): Generator<Said> {
  if (amounts.length === 0) return
  const vat = vatOf(text)
  const hasCosts = COSTS.test(text)
  const isAlone = amounts.length === 1
  // With no words of its own, as in «fianza: 300 € o 400 €», an amount is what the last one was.
  let isNamedForSale = true
  let isSold = false
  let isSum = false
  for (const [index, { cents, at, end }] of amounts.entries()) {
    const before = text.slice(amounts[index - 1]?.end ?? 0, at)
    const after = text.slice(end, amounts[index + 1]?.at)
    const beside = besideOf(after)
    if (/\p{L}{3}/u.test(before)) {
      isNamedForSale = isForSale(before)
      isSold = SOLD.test(before)
    }
    const isLast = index === amounts.length - 1
    const isSale =
      isNamedForSale &&
      (!hasCosts || isSold || SOLD.test(beside)) &&
      ![COSTS, NOT_SALE, LIMIT_AFTER].some((words) => words.test(beside)) &&
      !FROM_SO_MANY.test(isLast ? after : beside)

    const closest = [
      vatOf(isAlone ? before : (before.split(/[,;()]/).at(-1) ?? ''), { above: true }),
      vatOf(isAlone ? after : beside),
    ].filter((one) => one !== null)
    // What is said far from it is of all of them, unless it is the sum: «620 € + IVA (750,20 €)».
    isSum ||= vatOf(before, { above: true }) === 'with'
    const isWithout =
      closest.length > 0 ? closest.every((one) => one === 'without') : vat === 'without' && !isSum
    if (cents !== null) yield { cents, at, isSale, isWithout: vat && isWithout }
  }
}

/** Right after an amount: «de coste», «(IVA incluido)». In «620 € (coste: 410 €)» it is of the next one. */
function besideOf(after: string): string {
  const [, inside, next] = /^\s*(?:\(([^()]*)\)|([^,;:()]*))/.exec(after) ?? []
  return inside ?? next ?? ''
}

function toPrice(
  cents: bigint,
  source: string,
  isSale: boolean,
  isWithout: boolean | null,
  under: Context,
): Price {
  const vat = isWithout === null ? under : { isWithout, doubt: null }
  const isFit = isSale && !under.isAboutCosts
  return {
    cents,
    source,
    unfit: isFit ? (vat.isWithout ? null : HAS_VAT) : NOT_FOR_SALE,
    doubt: vat.doubt,
  }
}

interface Column {
  name: string
  /** A number under it is euros, even if it does not say so. */
  isPrice: boolean
  isSale: boolean
  vat: Vat | null
}

/** What the header of a column has to say for a number to be a price without its currency. */
const PRICE = /precio|\bpvp\b|importe|€|\beuros?\b/i
/** Money that is not in euros, or that is not exact. */
const NOT_A_PRICE =
  /\bmil(?:es|lones)?\b|[$£]|\busd\b|\bdesde\b|\bhasta\b|\ba partir de\b|\bantes\b/i
const YEAR = /\b20\d\d\b/

function toColumns(header: string[]): Column[] {
  const years = header.map((name) => Number(YEAR.exec(name)?.[0] ?? 0))
  const newest = years.reduce((last, year) => Math.max(last, year), 0)
  return header.map((name, at) => {
    const vat = vatOf(name, { above: true })
    const isRate = name.includes('%') && vat !== 'without'
    // Two price lists side by side are the old one and the new one.
    const isOld = (years[at] ?? 0) > 0 && (years[at] ?? 0) < newest
    const isSale = ![COSTS, NOT_SALE, NOT_A_PRICE, SUM_OR_LIMIT].some((words) => words.test(name))
    return { name, isPrice: PRICE.test(name), isSale: isSale && !isRate && !isOld, vat }
  })
}

const NO_COLUMN: Column = { name: '', isPrice: false, isSale: true, vat: null }

function* inRow(cells: string[], columns: Column[], under: Context): Generator<Price> {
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
  const rowVat = vatOfRow(words, columns)
  // What goes before a price says what it is. So does the name of the row, wherever it is.
  let isNamedForSale = isForSale(words.find((cell) => /\p{L}{3}/u.test(cell)) ?? '')
  for (const [at, cell] of cells.entries()) {
    if (words[at]) isNamedForSale &&= isForSale(cell)
    const inCell = amounts[at] ?? []
    if (inCell.length === 0) continue
    const column = columns[at] ?? NO_COLUMN
    const priced = around(column.name ? `${column.name}: ${cell}` : cell, 0)
    const source = [label, priced].filter(Boolean).join(' · ')
    const columnVat = column.vat && column.vat === 'without'
    for (const { cents, isSale, isWithout } of saidOf(cell, inCell)) {
      const isSold = isSale && column.isSale && isNamedForSale
      yield toPrice(cents, source, isSold, isWithout ?? columnVat ?? rowVat, under)
    }
  }
}

const YES_OR_NO = /^(?:(s[ií]|x|✓|✔)|no)(?!\p{L})/iu

/** Whether a row says in its words that it is without VAT. Null when it does not speak of it. */
function vatOfRow(words: string[], columns: Column[]): boolean | null {
  const said = words.flatMap((cell, at) => {
    const vat = vatOf(cell)
    if (vat) return [vat === 'without']
    // A column to answer to: «IVA incluido».
    const answer = columns[at]?.vat === 'with' && YES_OR_NO.exec(cell)
    return answer ? [answer[1] === undefined] : []
  })
  return said.length > 0 ? said.every(Boolean) : null
}

/** A cell with a number and nothing else, except perhaps its currency. */
const ONLY_NUMBER = /^(€|eur)?\s?(\d[\d.,\s]{0,24}?)\s?(€|eur(?:os?)?)?$/i

function amountsInCell(cell: string, { isPrice }: Column): Amount[] {
  const [, before, number, after] = ONLY_NUMBER.exec(cell) ?? []
  if (!number || !(before || after || isPrice)) return amountsIn(cell)
  // Alone in its cell, a number with spaces is only one number: 12 345,50.
  const cents = toCents(number.replace(/\s(?=\d{3}\b)/g, '.'))
  return [{ written: cell, cents, at: 0, end: cell.length }]
}

const cellsOf = (line: string) =>
  line
    .split(/(?<!\\)\|/)
    .slice(1)
    .map((cell) => cell.trim())

/** With the marks that close it, never many, and only if the next one starts like a sentence. */
const END_OF_SENTENCE = /(?<=[.;!?][*_»")]{0,4})\s+(?=[*_«"(¿¡]{0,4}\p{Lu})/gu

function sentencesOf(line: string): { text: string; from: number }[] {
  let from = 0
  return line.split(END_OF_SENTENCE).map((text) => {
    const at = line.indexOf(text, from)
    from = at + text.length
    return { text, from: at }
  })
}

const AROUND = 100

function around(line: string, at: number, room = AROUND): string {
  const [from, to] = [Math.max(0, at - room), at + room]
  const text = line.slice(from, to).replace(/^\s*(?:(?:[-*+•#>]+|\d{1,3}[.)])\s+)+/, '')
  return `${from > 0 ? '…' : ''}${text.trim()}${to < line.length ? '…' : ''}`.replace(/\.$/, '')
}

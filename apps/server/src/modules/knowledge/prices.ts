import { LINE_UNDER_HEADER, ROW, titleLevel } from './passages.ts'
import { mentionsVat, together, type Vat, vatOf } from './vat.ts'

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
const HAS_VAT = 'ya lleva el IVA'

/** All the clear amounts of a document in their order, the ones that are of no use too. */
export function* readPrices({ title, text }: { title: string; text: string }): Generator<Price> {
  const lines = unwrap(text.split('\n'))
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
        for (const said of saidOf(text, amountsIn(text))) {
          const source = around(line, from + said.at)
          yield toPrice(said, source, toTold(said.vat, source), under)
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

/**
 * In a PDF a sentence always goes on in the next line, and «no hay que / sumar el IVA» says the opposite
 * when only its second half is read. One line too many makes it less plain, which is only one notice
 * more. The lines that do not speak of it stay as they are: each price is shown with its own words.
 */
function unwrap(lines: string[]): string[] {
  const sentences: string[][] = []
  for (const [index, line] of lines.entries()) {
    const last = sentences.at(-1)
    if (last && goesOn(lines[index - 1] ?? '', line)) last.push(line)
    else sentences.push([line])
  }
  return sentences.flatMap((parts) => {
    const whole = parts.length > 1 ? parts.map((part) => part.trim()).join(' ') : ''
    return whole && mentionsVat(whole) ? [whole] : parts
  })
}

const IS_OVER = /[.:;!?…][*_»")]{0,4}$/
/** «Canarias y Ceuta:» and, under it, «sin IVA». */
const IS_OPEN = /:[*_»")]{0,4}$/
/** The number of a note, which a PDF may have in a line of its own because it is higher up. */
const IS_MARK = /^\s*(?:[¹²³⁴⁵⁶⁷⁸⁹†‡]|\*{1,3}|[([]\d[)\]])\s*$/
const IS_HALF =
  /(?:[,+(]|(?<!\p{L})(?:de|del|el|la|los|las|un|una|no|ni|y|e|o|con|sin|m[aá]s|que|se|al?|en|por|para|su|est[aá]n?|va|van|hay|incluyen?|IVA))$/iu
/** Small letters, «+ IVA» or «% de IVA». */
const IS_REST = /^\s*(?:\p{Ll}|%|\+\s*[\d\p{L}])/u
const TAX_FIRST = /^\s*(?:IVA\b|I\.\s?V|IMP|IGIC|IPSI|VAT\b)/i
const AMOUNT_FIRST = /^\s*(?:(?:€|eur)\s?\d|\d[\d.,\s]{0,24}(?:€|eur))/i
const isShouted = (line: string) => !/\p{Ll}|€$/u.test(line)

function goesOn(line: string, next: string): boolean {
  if ([line, next].some((one) => !one.trim() || ROW.test(one) || titleLevel(one) > 0)) return false
  const end = line.slice(-AROUND).trimEnd()
  // «Precio sin IVA» and, under it, «620 €». Or the other way round.
  const hasAmount = amountsIn(end).length > 0
  if (hasAmount ? TAX_FIRST.test(next) : AMOUNT_FIRST.test(next)) return true
  if (IS_OPEN.test(end)) return /^\s*\p{Ll}/u.test(next) && amountsIn(next).length === 0
  if (IS_OVER.test(end)) return false
  return [
    IS_MARK.test(line),
    IS_HALF.test(end),
    IS_REST.test(next),
    // The name of the tax starts very few sentences.
    TAX_FIRST.test(next),
    isShouted(line) && isShouted(next),
  ].some(Boolean)
}

/** What a document says of the VAT of a price, and with what words. */
interface Told {
  vat: Vat
  quote: string
}
const toTold = (vat: Vat | null, text: string): Told | null =>
  vat && { vat, quote: around(text, 0) }

/** What a price inherits from the titles it is under, when it says nothing itself. */
interface Context {
  isAboutCosts: boolean
  hasVat: boolean
  doubt: string | null
}
/** A title and all that it has under it, up to the next one like it. The first is the whole document. */
interface Section {
  level: number
  above: Section | null
  /** What it says of the VAT of all its prices, and not only of the one next to it. */
  says: Told | null
  /** There, or under its own titles. Without any, what it says is for the rest: «Notas». */
  hasPrices: boolean
  /** Its title says «sin IVA». Without prices under it, that is only what it is going to talk about. */
  isTopic: boolean
  /** Its title says that something has been added to them: «Particulares». */
  hint: string | null
  isAboutCosts: boolean
}

function readSections(title: string, lines: string[]): Context[] {
  const sections: Section[] = []
  /** The first thing that is said only of one price. */
  let ofOne: string | null = null
  const open = (level: number, name: string): Section => {
    let above = sections.at(-1) ?? null
    while (above && above.level >= level) above = above.above
    const isAboutCosts = above?.isAboutCosts || COSTS.test(name)
    const hint = FOR_ANYBODY.test(name) ? around(name, 0) : null
    const section = {
      level,
      above,
      says: null,
      hasPrices: false,
      isTopic: false,
      hint,
      isAboutCosts,
    }
    sections.push(section)
    return section
  }
  let section = open(0, title)
  /** «* IVA no incluido» is only about «620 €*». With no mark, or with «Precio*», it is about all. */
  const hasMarks = lines.some(
    (line, index) => MARK.test(line) && !LINE_UNDER_HEADER.test(lines[index + 1] ?? ''),
  )
  const isFootnote = (text: string) =>
    NUMBERED_NOTE.test(text) || (hasMarks && STARRED_NOTE.test(text))
  const listen = (line: string, as: 'name' | 'sentence') => {
    if (!mentionsVat(line)) return
    for (const { text, hasAmount } of sentencesOf(line)) {
      const said = vatOf(text, { as })
      // A name alone, like the title of a clause, says nothing.
      if (!said || said === 'tax') continue
      const vat = isFootnote(text) ? 'unclear' : said
      if (hasAmount) ofOne ??= around(text, 0)
      else section.says = both(section.says, toTold(vat, text))
    }
  }
  listen(title, 'name')
  for (const [index, line] of lines.entries()) {
    const level = titleLevel(line)
    if (level > 0) section = open(level, line)
    const isRow = ROW.test(line)
    if (/\d/.test(line) && (isRow || CURRENCY.test(line))) {
      for (let one: Section | null = section; one && !one.hasPrices; one = one.above) {
        one.hasPrices = true
      }
    }
    if (isRow) listen(ofAllRows(line, lines[index + 1]), 'sentence')
    else listen(line, level > 0 ? 'name' : 'sentence')
    if (level > 0) section.isTopic = section.says?.vat === 'without'
  }
  const judge = judgeOf(sections, ofOne)
  return sections.map((section) => ({ isAboutCosts: section.isAboutCosts, ...judge(section) }))
}

const CURRENCY = /€|\beur(?:os?)?\b/i
const MARK = /[\p{L}\d€)]\s?\(?\\?\*{1,3}\)?(?=\s|\||$)/u
const STARRED_NOTE = /^\s*(?:[-•]\s)?\(?\\?\*/
const NUMBERED_NOTE = /^\s*(?:[-•*]\s)?(?:[¹²³⁴⁵⁶⁷⁸⁹†‡]|[([]\d[)\]])/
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

/** Two things that are said of the same prices. When they are not the same, the one to look at. */
function both(one: Told | null, other: Told | null): Told | null {
  if (!one || !other) return one ?? other
  const vat = together([one.vat, other.vat]) ?? 'unclear'
  return { vat, quote: (one.vat === 'without' ? other : one).quote }
}

/**
 * What the prices of a section inherit. The closest title that says something is the one that knows.
 * If there is none, the sections without prices, which speak for the rest. And it is only sure of it
 * when these do not say otherwise.
 */
function judgeOf(sections: Section[], ofOne: string | null) {
  const inNotes = sections
    .filter(({ hasPrices, isTopic }) => !hasPrices && !isTopic)
    .map(({ says }) => says)
    .reduce(both, null)
  const elsewhere = sections.find(({ says }) => says)?.says?.quote
  const doubt = (what: string) => ({ hasVat: false, doubt: what })
  const nobody = elsewhere
    ? `dice «${elsewhere}», pero en otro apartado`
    : ofOne
      ? `solo dice «${ofOne}»`
      : 'no dice si sus precios llevan IVA'

  return (section: Section): Omit<Context, 'isAboutCosts'> => {
    let from: Section | null = section
    let hint = from.hint
    while (from && !from.says) {
      from = from.above
      hint ??= from?.hint ?? null
    }
    const said = both(from?.says ?? null, inNotes)
    if (!said) return doubt(nobody)
    if (said.vat === 'unclear') return doubt(`dice «${said.quote}»`)
    if (said.vat === 'without' && hint && from !== section) return doubt(`dice «${hint}»`)
    return { hasVat: said.vat === 'with', doubt: null }
  }
}

/** What a thing costs the house. A whole section is about it when its title says so. */
const COSTS =
  /\bcost[eo]s?\b|\bnos (?:cuesta|sale|cobra|vale)|\bcompra(?:s|r|n|mos|d[oa]s?)?\b|\badquisici|\bproveedor|\bfabricante|\bdistribuidor(?!\s+(?:de\s+(?:\d|aire|agua|gas)|hidr))|\bpvd\b|\bm[aá]rg[ei]n/i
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
}

/** What a sentence or a cell says of each of its clear amounts. One by one: there can be thousands. */
function* saidOf(text: string, amounts: Amount[]): Generator<Said> {
  if (amounts.length === 0) return
  const hasCosts = COSTS.test(text)
  const speaksOfVat = mentionsVat(text)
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
    if (speaksOfVat) {
      const name = nameOf(before)
      const own = index === 0 ? vatOf(before, { as: 'name', plus: 'unclear' }) : vatOfNext(before)
      // «Sin IVA: split 620 €, cassette 1.980 €» is of both. «Precio sin IVA: 620 €», only of that one.
      if (index === 0 && !mentionsVat(name)) heading = own
      const closest = together([own, vatAfter(isLast ? after : beside)])
      vat = closest ?? (WORD.test(name) ? heading : null) ?? 'unclear'
    }
    if (cents !== null) yield { cents, at, isSale, vat }
  }
}

const WORD = /\p{L}{3}/u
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
  if (WORD.test(name)) return vatOf(name, { as: 'name', plus: 'with' })
  return vatOf(before, { as: 'name', plus: 'with' }) === 'with' ? 'with' : null
}

/** «620 € el split de pared, sin IVA»: the words that touch the amount only say what it is. */
function vatAfter(after: string): Vat | null {
  const [touching = ''] = /^[^,;:()]*/.exec(after) ?? []
  const vat = vatOf(mentionsVat(touching) ? after : after.slice(touching.length))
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
  const inWords = ofWords(words, columns).reduce<Told | null>(both, null)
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
      const told = both(both(toTold(said.vat, cell), inHeader), inWords)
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

const cellsOf = (line: string) =>
  line
    .split(/(?<!\\)\|/)
    .slice(1)
    .map((cell) => cell.trim())

/** With the marks that close it, never many, and only if the next one starts like a sentence. */
const END_OF_SENTENCE = /(?<=[.;!?][*_»")]{0,4})\s+(?=[*_«"(¿¡]{0,4}\p{Lu})/gu

const OF_ALL_PRICES = /\b(?:precios|importes|tarifas)\b/i

/** «Un split: 620 €. IVA no incluido.» is about that price, so it is only one sentence. */
function sentencesOf(line: string) {
  const sentences: { text: string; from: number; hasAmount: boolean }[] = []
  let end = 0
  for (const text of line.split(END_OF_SENTENCE)) {
    const from = line.indexOf(text, end)
    end = from + text.length
    const last = sentences.at(-1)
    const hasAmount = amountsIn(text).length > 0
    if (last?.hasAmount && !hasAmount && mentionsVat(text) && !OF_ALL_PRICES.test(text)) {
      last.text = line.slice(last.from, end)
    } else sentences.push({ text, from, hasAmount })
  }
  return sentences
}

const AROUND = 100

function around(line: string, at: number, room = AROUND): string {
  const [from, to] = [Math.max(0, at - room), at + room]
  const text = line.slice(from, to).replace(/^\s*(?:(?:[-*+•#>]+|\d{1,3}[.)])\s+)+/, '')
  return `${from > 0 ? '…' : ''}${text.trim()}${to < line.length ? '…' : ''}`.replace(/\.$/, '')
}

import { LINE_UNDER_HEADER, ROW } from './passages.ts'

// Agents copy the prices of an offer from a document, and code makes sure that they are there. Nobody
// writes prices in just one way, so this only takes the ones that can be read in one. A price that is
// not understood turns a line down and somebody has a look at it. One that is misunderstood gets sold.

/** Euros that a text mentions. Without cents when it is not clear how many, or they are not a price. */
export interface Amount {
  written: string
  cents: bigint | null
  /** Where it starts. */
  at: number
}

const AMOUNT = /(\d[\d.,\s]{0,24})(?:€|eur(?:os?)?\b)|(?:€|\beur(?:os)?)\s?(\d[\d.,\s]{0,24})/gi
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
    const { 0: written, 1: number, 2: afterSign = '', index: at } = match
    const end = at + written.length
    const before = text.slice(Math.max(0, at - BESIDE), at)
    const isPrice =
      !GLUED.test(before) &&
      !RANGE_BEFORE.test(before) &&
      !RANGE_AFTER.test(text.slice(end, end + BESIDE))
    const digits = (number ?? afterSign.replace(/[.,\s]+$/, '')).trim()
    return { written: written.trim(), cents: isPrice ? toCents(digits) : null, at }
  })

/** 620 · 620,5 · 620.50 · 1120,00 · 1.120,50. The rest could be read in two ways, like 1,120. */
function toCents(number: string): bigint | null {
  const hasThousands = /^[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/.test(number)
  const [, euros, cents = ''] =
    /^(\d{1,9})(?:[.,](\d{1,2}))?$/.exec(hasThousands ? number.replaceAll('.', '') : number) ?? []
  return euros === undefined ? null : BigInt(euros + cents.padEnd(2, '0'))
}

/** VAT is added afterwards, so a price that already has it does not count. */
const WITH_VAT = /\bcon (?:el )?iva\b|\biva (?:ya )?incl/i
const WITHOUT_VAT = /\bsin (?:el )?iva\b|\biva no incl|(?:\+|\bmás) iva\b/i

/** What the header of a column has to say for a number to be a price without its currency. */
const PRICE = /precio|\bpvp\b|importe|€|\beuros?\b/i
/** Money that is not what something is sold for, or that is not in euros. */
const NOT_A_PRICE = /coste|compra|descuento|\bdto\b|margen|%|\bmil(?:es|lones)?\b|[$£]|\busd\b/i
/** A cell with a number and nothing else, except perhaps its currency. */
const ONLY_NUMBER = /^(€|eur)?\s?(\d[\d.,\s]*?)\s?(€|eur(?:os?)?)?$/i

/** Enough to choose from when the same price is in many places. */
const SOURCES_MAX = 50

/**
 * Where a document gives each of these prices, with its own words. The ones that are not there do not
 * come back.
 */
export function findPrices(text: string, wanted: ReadonlySet<bigint>): Map<bigint, string[]> {
  const found = new Map<bigint, string[]>()
  const add = (cents: bigint | null, source: () => string) => {
    if (cents === null || !wanted.has(cents)) return
    const sources = found.get(cents) ?? []
    if (sources.length < SOURCES_MAX) sources.push(source())
    found.set(cents, sources)
  }
  const lines = text.split('\n')
  // The header of a column only speaks for its column, and any other sentence for the whole document.
  const allWithVat = lines.some((line) => !ROW.test(line) && WITH_VAT.test(line))
  const isWithoutVat = (place: string) =>
    !WITH_VAT.test(place) && (!allWithVat || WITHOUT_VAT.test(place))

  let header: string[] | null = null
  for (const [index, line] of lines.entries()) {
    if (!ROW.test(line)) {
      header = null
      if (!isWithoutVat(line)) continue
      for (const { cents, at } of amountsIn(line)) add(cents, () => around(line, at))
      continue
    }
    const cells = cellsOf(line)
    if (!header) {
      const isHeader = LINE_UNDER_HEADER.test(lines[index + 1] ?? '')
      header = isHeader ? cells : []
      if (isHeader) continue
    }
    for (const [at, cell] of cells.entries()) {
      const column = header[at] ?? ''
      if (NOT_A_PRICE.test(column) || !isWithoutVat(`${column} ${cell}`)) continue
      for (const cents of centsIn(cell, column)) {
        add(cents, () => rowWith(cells, at, column))
      }
    }
  }
  return found
}

function centsIn(cell: string, column: string): (bigint | null)[] {
  const [, before, number, after] = ONLY_NUMBER.exec(cell) ?? []
  if (!number || !(before || after || PRICE.test(column))) {
    return amountsIn(cell).map(({ cents }) => cents)
  }
  // Alone in its cell, a number with spaces is only one number: 12 345,50.
  return [toCents(number.replace(/\s(?=\d{3}\b)/g, '.'))]
}

const cellsOf = (line: string) =>
  line
    .split(/(?<!\\)\|/)
    .slice(1)
    .map((cell) => cell.trim())

/** The other amounts of the row do not help to recognise it, and may be nobody else's business. */
const rowWith = (cells: string[], price: number, column: string) =>
  cells
    .map((cell, at) => {
      if (at === price) return column ? `${column}: ${cell}` : cell
      return /[€%]/.test(cell) ? '' : cell
    })
    .filter(Boolean)
    .join(' · ')

const AROUND = 100

function around(line: string, at: number): string {
  const [from, to] = [Math.max(0, at - AROUND), at + AROUND]
  const text = line.slice(from, to).replace(/^\s*(?:(?:[-*+•#>]+|\d{1,3}[.)])\s+)+/, '')
  return `${from > 0 ? '…' : ''}${text.trim()}${to < line.length ? '…' : ''}`.replace(/\.$/, '')
}

import { ROW } from './passages.ts'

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
export function toCents(number: string): bigint | null {
  const hasThousands = /^[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/.test(number)
  const [, euros, cents = ''] =
    /^(\d{1,9})(?:[.,](\d{1,2}))?$/.exec(hasThousands ? number.replaceAll('.', '') : number) ?? []
  return euros === undefined ? null : BigInt(euros + cents.padEnd(2, '0'))
}

const CURRENCY = /€|\beur(?:os?)?\b/i
export const hasPrice = (line: string) => /\d/.test(line) && (ROW.test(line) || CURRENCY.test(line))

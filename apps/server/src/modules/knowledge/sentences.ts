import { amountsIn } from './amounts.ts'
import { ITEM, ROW, titleLevel } from './passages.ts'
import { AROUND } from './quote.ts'
import { mentionsVat } from './vat.ts'

export const WORD = /\p{L}{3}/u

/**
 * In a PDF a sentence always goes on in the next line, and «no hay que / sumar el IVA» says the opposite
 * when only its second half is read. One line too many makes it less plain, which is only one notice
 * more. The lines that do not speak of it stay as they are: each price is shown with its own words.
 */
export function unwrap(lines: string[]): string[] {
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
  /(?:[,+(]|(?<!\p{L})(?:de|del|el|la|los|las|un|una|no|ni|y|e|o|con|sin|m[aá]s|que|se|al?|en|por|para|su|est[aá]n?|va|van|hay|incluyen?|sobre|valor))$/iu
/** «El IVA» and, under it, «(21 %) no incluido». A capital letter starts something else. */
const ENDS_IN_TAX = /(?<!\p{L})IVA$/iu
const IS_NEW = /^\s*\p{Lu}/u
/** Small letters, «+ IVA» or «% de IVA». */
const IS_REST = /^\s*(?:\p{Ll}|%|\+\s*[\d\p{L}])/u
const TAX_FIRST = /^\s*(?:IVA\b|I\.\s?V|IMP|IGIC|IPSI|VAT\b)/i
const AMOUNT_FIRST = /^\s*(?:(?:€|eur)\s?\d|\d[\d.,\s]{0,24}(?:€|eur))/i
const isShouted = (line: string) => !/\p{Ll}|€$/u.test(line)

function goesOn(line: string, next: string): boolean {
  if ([line, next].some((one) => !one.trim() || ROW.test(one) || titleLevel(one) > 0)) return false
  // «+ IVA» is no item of a list.
  if (ITEM.test(next) && !next.trim().startsWith('+')) return false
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
    ENDS_IN_TAX.test(end) && !IS_NEW.test(next),
    // The name of the tax starts very few sentences.
    TAX_FIRST.test(next),
    isShouted(line) && isShouted(next),
  ].some(Boolean)
}

/** With the marks that close it, never many, and only if the next one starts like a sentence. */
const END_OF_SENTENCE = /(?<=[.;!?][*_»")]{0,4})\s+(?=[*_«"(¿¡]{0,4}\p{Lu})/gu

const OF_ALL_PRICES = /\b(?:precios|importes|tarifas)\b/i

/** «Un split: 620 €. IVA no incluido.» is about that price, so it is only one sentence. */
export function sentencesOf(line: string) {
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

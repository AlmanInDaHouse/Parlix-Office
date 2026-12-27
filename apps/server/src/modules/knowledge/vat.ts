// An offer adds the VAT by itself, so a price that already has it would be charged with it twice. Nobody
// says it in just one way. Only the clear ways of saying that it is not inside are good enough for a
// price, and what is not understood is never taken for one of them.

/** What a piece of text says of the VAT of its prices. `unclear`: it mentions it, and that is all. */
export type Vat = 'without' | 'with' | 'both' | 'unclear'

const MENTIONS =
  /\biva\b|\bi\.\s?v\.\s?a\b|\bimpuestos?\b|\bimp\.\s?(?:no\s)?inc|\bigic\b|\bipsi\b|\bvat\b|\btax(?:es)?\b/i

export const mentionsVat = (text: string) => MENTIONS.test(text)

/** All its names, and not those of other taxes: «impuestos municipales». */
const NAMES =
  /\bi\.\s?v\.\s?a\b\.?|\bimpuestos?\b(?! (?:municipal|local|especial|autonomic))|\bimp\.|\bigic\b|\bipsi\b|\bvat\b|\btax(?:es)?\b/g

/** Always in the same way, and without the rate: «el 21 % de I.V.A.» is «el de iva». */
const plain = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(NAMES, 'iva ')
    .replace(/\(?\b\d{1,2}(?:[.,]\d{1,2})?\s?%\)?/g, ' ')
    // «IVA: incluido», «IVA (incluido)», «no incluye: IVA».
    .replace(/(\biva|\binc\w*)\s*[:=(]/g, '$1 ')
    .replace(/\s+/g, ' ')

const { raw } = String
const anyOf = (words: string) => `(?:(?:${words}) )*`
const SMALL =
  'el|los|la|las|su|sus|un|de|del|todos|todas|vigente|general|legal|correspondiente|aplicable'
/** What can be in the middle without changing what is said. */
const THE = anyOf(SMALL)
/** The same, and what else a price can have inside: «los portes y el IVA». */
const AND = anyOf(`${SMALL}|y|e|o|ni|portes?|transportes?|envios?|instalacion|montaje|gastos|tasas`)
const IS = anyOf('ya|se|va|van|ira|iran|esta|estan|viene|vienen|cobra|factura')
const INSIDE = raw`inc(?:l\w*)?\b`
/** «Suma», «se añadirá». Not «sumado» nor «añadido», which is when it has already been done. */
const ADD = raw`(?:sum|anad|aplic|agreg|carg|repercut)(?!\w*[ai]d[oa])\w*`
/** What comes after can take it back: «+ IVA incluido», «sin IVA adicional». */
const AND_NOT_INSIDE = raw`(?! ${IS}${INSIDE}|, ${IS}${INSIDE}\W*$)`
const ADDED = raw`(?:\+|\bmas) ?${AND}iva\b${AND_NOT_INSIDE}`

/** Said the other way round by what goes before, not far from it: «no hay que sumar el IVA». */
const NEAR = '[^.,;:()]{1,60}?'
const DENIED = new RegExp(
  [
    raw`\b(?:no|nunca|tampoco)\b${NEAR}\b(?:${ADD}|sin) ${THE}iva\b`,
    raw`\bya\b${NEAR}\b${ADD} ${THE}iva\b`,
    raw`\bsin (?!${ADD})${NEAR}\b${ADD} ${THE}iva\b`,
  ].join('|'),
  'g',
)
const WITHOUT = new RegExp(
  [
    raw`\bsin (?:(?:incluir|contar|anadir|sumar|aplicar) )?${THE}iva\b(?! (?:adicional|extra|ocult))`,
    raw`\bsin (?!${THE}iva\b)${AND}iva\b${AND_NOT_INSIDE}`,
    raw`\bs/ ?iva\b`,
    raw`\bni ${THE}iva\b`,
    raw`\biva ${AND}no ${IS}${INSIDE}`,
    raw`\bno ${IS}(?:${INSIDE}|llevan?|contienen?|tienen?) ${AND}iva\b${AND_NOT_INSIDE}`,
    raw`\biva ${AND}${IS}(?:aparte|excl\w*)`,
    raw`\bexcl\w*\.? ${AND}iva\b${AND_NOT_INSIDE}`,
    raw`\b(?:antes|a falta) ${THE}iva\b`,
    ADDED,
    raw`\b${ADD} ${THE}iva\b`,
    raw`\biva ${THE}se (?:les? )?${ADD}`,
  ].join('|'),
  'g',
)
const WITH = new RegExp(
  [
    raw`\bcon ${AND}iva\b`,
    raw`\bc/ ?iva\b`,
    raw`\biva ${AND}${IS}${INSIDE}`,
    raw`\b${INSIDE}\.? ${IS}${AND}iva\b`,
    raw`\b(?:llevan?|contienen?|tienen?) (?:ya )?${AND}iva\b`,
  ].join('|'),
)
const IS_ADDED = new RegExp(ADDED)

/**
 * With `above`, the text goes before a number or on top of it: «620 € + IVA» is without it, but in
 * «620 € + IVA: 750,20 €» or in a column called «Precio + IVA», the second one has it.
 */
export function vatOf(text: string, { above = false } = {}): Vat | null {
  if (!mentionsVat(text)) return null
  const said = plain(text).replace(DENIED, 'iva')
  if (above && IS_ADDED.test(said)) return 'with'
  const rest = said.replace(WITHOUT, ' ')
  if (rest === said) return WITH.test(said) ? 'with' : 'unclear'
  return WITH.test(rest) ? 'both' : 'without'
}

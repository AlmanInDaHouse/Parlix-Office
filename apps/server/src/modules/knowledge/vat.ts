import { around } from './quote.ts'

// An offer adds the VAT by itself, so a price that already has it would be charged with it twice. Nobody
// says it in just one way, and whoever tries to understand them all ends up taking one for its opposite.
// So only a few plain ways are understood here, each of them from its first word to its last. With any
// other, somebody has a look: at worst it is a notice too many, and never money.

/**
 * What a piece of text says of the VAT of its prices. `unclear`: something, and not in one of the plain
 * ways. `tax`: only its name, and next to an amount that means that the amount is the VAT itself.
 */
export type Vat = 'without' | 'with' | 'unclear' | 'tax'

const MENTIONS =
  /\biva\b|\bi\.\s?v\.\s?a\b|\bimpuestos?\b|\bimp\.\s?(?:no\s)?inc|\bigic\b|\bipsi\b|\bvat\b|\btax(?:es)?\b|\bbase imponible\b/i

export const mentionsVat = (text: string) => MENTIONS.test(text)
/** «Instalación no incluida», «portes aparte»: something else that a price may have inside or not. */
export const isAboutOthers = (text: string) =>
  clausesOf(plain(text)).every((clause) => isAboutPrices(clause, true))

/** All its names, and not those of other taxes: «impuestos municipales». */
const NAMES =
  /\bi\.\s?v\.\s?a\b\.?|\bimpuestos?\b(?: sobre el valor anadido)?(?! (?:municipal|local|especial|autonomic))|\bimp\.|\bigic\b|\bipsi\b|\bvat\b|\btax(?:es)?\b/g

/** Always in the same way: «el 21 % de I.V.A.» is «el de iva», and «s/IVA», «sin iva». */
const plain = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[*_#`~"«»“”\\]/g, ' ')
    .replace(NAMES, 'iva ')
    .replace(/\bbase imponible\b/g, 'precio sin iva')
    .replace(/(\d)[.,](?=\d{3}|\d{1,2}\s?€)/g, '$1')
    .replace(/\(?\b\d{1,2}(?:[.,]\d{1,2})?\s?(?:%|por ciento\b)\)?/g, ' ')
    .replace(/\bs\/\s?(?=iva\b)/g, 'sin ')
    .replace(/\bc\/\s?(?=iva\b)/g, 'con ')
    .replace(EACH, ' por ')
    .replace(/\//g, ' ')
    .replace(/\+/g, ' + ')
    // «IVA: no incluido», «IVA (incluido)», «no incluye: IVA».
    .replace(/(\biva)\s*[:=(]\s*(?=(?:no|ya|sin|aparte)\b|inc|excl)/g, '$1 ')
    .replace(/(\binc\w*)\s*[:=(]\s*(?=(?:el |los )?iva\b)/g, '$1 ')
    .replace(/\s+/g, ' ')

/** From one comma, dot or bracket to the next. A dash between two spaces is one of them. */
const clausesOf = (said: string) =>
  said
    .replace(/(?<!\S)[-–—•]+(?!\S)/g, ';')
    .split(/[.,;:()[\]=·|¡!¿?…]/)
    .map((clause) => clause.trim())
    .filter(Boolean)

const { raw } = String
const anyOf = (words: string) => `(?:(?:${words}) )*`
const THE = 'el|la|los|las'
/** The VAT, with what may follow it without changing anything. */
const VAT = 'iva(?: (?:del?|al|tipo|vigente|general|legal|correspondiente|aplicable))*'
const SMALL = anyOf(`${THE}|de|del|un|su|sus|todos|ningun`)
/** What else a price may have inside or not. */
const OTHERS =
  'portes?|transportes?|(?:gastos de )?envios?|desplazamientos?|embalajes?|seguros?|instalacion|colocacion|montaje|material(?:es)?|mano de obra|puesta en marcha|legalizacion|tasas|recargos?(?: de equivalencia)?'
/** «Ni los portes ni el IVA». */
const AND = anyOf(`${THE}|de|del|al|un|todos|ningun|y|e|o|ni|${OTHERS}`)
const IS = 'se|esta|estan|es|son|va|van|ira|iran|viene|vienen|queda|quedan|ha|han|sido'
const INSIDE = raw`(?:inc(?:l(?:uid[oa]s?|uyen?|uded)?)?|(?:comprendid|incorporad|contemplad|reflejad|repercutid|sumad|anadid)[oa]s?)`
const ADD = '(?:sumar|anadir|aplicar|cargar|repercutir)'
const PRICES = '(?:precios?|importes?|tarifas?|cifras?|cantidades|cuotas?|honorarios)'
const IN_THEM = `(?: en (?:(?:${THE}|tod[oa]s?|est[aeo]s?|nuestr[oa]s?) )*(?:${PRICES}|lista|tabla)(?: (?:indicad|mostrad|publicad|expresad|marcad)[oa]s?| (?:de|que figuran en) (?:la|esta) (?:tarifa|lista|tabla)| que figuran a continuacion)?)?`
const UNIT =
  '(?:unidad|ud|metro|m2|hora|dia|mes|ano|semana|noche|jornada|persona|pieza|equipo|kilo|litro|sesion|visita|caja)'
/** «€/hora». */
const EACH = new RegExp(`/\\s?(?=${UNIT}\\b)`, 'g')
/** What each of them can end with. «Salvo error» is what every price list says. */
const END = raw`(?: (?:y|e|o|ni) (?:(?:${THE}) )?(?:${OTHERS}))*(?: (?:por|al|a la) ${UNIT})?(?: (?:en euros|euros|eur|€))?(?: 20\d\d)?(?: salvo (?:error|indicacion|que se (?:indique|diga|especifique)) ?.*)?`
const ways = (...all: string[]) => new RegExp(`^(?:${all.join('|')})${END}$`)

const WITHOUT = ways(
  raw`sin (?:(?:incluir|contar) )?${SMALL}${VAT}(?: ${INSIDE})?`,
  raw`sin ${AND}${VAT}`,
  raw`${VAT} sin (?:incluir|${ADD})`,
  raw`a ${ADD} ${SMALL}${VAT}`,
  raw`${VAT} a ${ADD}(?: (?:aparte|en (?:la )?factura))?`,
  raw`${AND}${VAT} ${AND}no ${anyOf(IS)}${INSIDE}${IN_THEM}`,
  raw`no ${anyOf(IS)}${INSIDE} ${AND}${VAT}${IN_THEM}`,
  raw`${INSIDE} ${AND}(?:pero no|no) (?:${INSIDE} )?${SMALL}${VAT}`,
  raw`no (?:llevan?|tienen?|contienen?|contemplan?|comprenden?) (?:(?:incluid|anadid)[oa]s? )?${AND}${VAT}(?: (?:${INSIDE}|anadid[oa]s?))?`,
  raw`${VAT} ${AND}${anyOf(`${IS}|cobran?|facturan?|pagan?`)}(?:aparte|por separado|excl(?:uid[oa]s?)?)${IN_THEM}`,
  raw`excl(?:uid[oa]s?|uyen?)? ${AND}${VAT}`,
  raw`antes ${AND}${VAT}`,
  raw`aparte ${SMALL}${VAT}`,
  raw`hay que ${ADD}(?:les?)? ${SMALL}${VAT}`,
  raw`faltan? (?:por )?(?:${ADD}(?:les?)? )?${SMALL}${VAT}`,
  raw`se (?:les? )?${ADD}an? ${SMALL}${VAT}`,
  raw`se (?:incrementaran?|veran? incrementad[oa]s?) (?:con|en) ${SMALL}${VAT}`,
  // «Se añade» may be already done. «Se añade al final» is not.
  raw`${VAT} se (?:les? )?${ADD}an?`,
  raw`${VAT} se (?:les? )?(?:sumar?|anadir?|anade|aplicar?|cargar?|calcular?|cobrar?|facturar?|abonar?|liquidar?)a?n? (?:aparte|por separado|al final|al facturar|despues|luego|en (?:la )?(?:factura|caja))`,
)
const PLUS = ways(raw`(?:\+|mas) ${SMALL}${VAT}`)
const WITH = ways(
  raw`con ${AND}${VAT}(?: (?:${INSIDE}|dentro))?`,
  raw`${VAT} ${AND}${anyOf(`${IS}|ya`)}(?:${INSIDE}|dentro)${IN_THEM}`,
  raw`(?:ya )?${INSIDE} (?:ya )?${AND}${VAT}`,
  raw`(?:ya )?(?:llevan?|tienen?) (?:ya )?(?:incluid[oa]s? )?${AND}${VAT}(?: (?:${INSIDE}|dentro))?`,
)
/** «Cuota de IVA», «IVA (€)». */
const TAX = new RegExp(`^${anyOf(`${THE}|de|del|importe|cuota|total|tipo|€|euros?|eur`)}${VAT}$`)
const NO_WORDS = /^(?:[\d\s€]|euros?|eur)*$/
const isOnlyTheTax = (clause: string) =>
  clause.length <= LONGEST && (TAX.test(clause) || NO_WORDS.test(clause))

const PRICE = `${PRICES}(?: base)?|pvp|valid[oa]s?`
/** A word that says nothing of the VAT and that can go before it in a sentence about prices. */
const HARMLESS = new RegExp(
  `^(?:(?:por|al|a la|cada) ${UNIT}|${THE}|lo|un|una|del?|en|al?|y|e|o|por|${IS}|dan?|entienden?|expresan?|expresad[oa]s?|indican?|indicad[oa]s?|muestran?|mostrad[oa]s?|figuran?|anterior(?:es)?|siguientes?|est[aeo]s?|todos?|todas?|nuestr[oa]s?|nuev[oa]s?|dich[oa]s?|${PRICE}|lista|listado|catalogo|valores|net[oa]s?|unitari[oa]s?|recomendad[oa]s?|orientativ[oa]s?|vigentes?|finales|final|cerrados?|notas?|importante|observaciones|condiciones|pago(?: a [0-9]+ dias)?|contado|ello|esto|eso|euros?|eur|€|[0-9]+|[a-z])(?: |$)`,
)
const IS_PRICE = new RegExp(`^(?:${PRICE}) `)
/** Whose prices they are, and until when: «precios de instalación para empresas». */
const OF_WHAT =
  /^(?:del?|para|por|en|al?|y|e|hasta|desde) (?:(?:el|la|los|las|est[aeo]s?|nuestr[oa]s?) )?(?!(?:antes|que|quien|quienes|si|no|sin|con|iva)\b)[^ +]+(?: |$)/
/** The same when they are all of them. «Los precios de instalación no llevan IVA» makes the others doubtful. */
const OF_ALL =
  /^(?:del?|para|en|al?|hasta|desde|durante) (?:(?:el|la|los|las|est[aeo]s?|nuestr[oa]s?) )?(?:tarifas?|listas?|documento|catalogo|hoja|tabla|pagina|venta|publico|euros|peninsula|\d{1,4}|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre|[0-9a-z]+ (?:dias|meses))(?: |$)/
/** What else they have inside or not: «portes no incluidos». */
const ABOUT_OTHERS = new RegExp(
  `^(?=.*\\b(?:${OTHERS})\\b)(?=.*\\b${INSIDE}\\b)${anyOf(`${THE}|del?|y|e|o|ni|no|${IS}|${INSIDE}|${OTHERS}`)}$`,
)
/** «Portes aparte, sin IVA» is about the carriage. «Precios sin IVA, portes aparte», about the prices. */
const REST_OF_THEM = new RegExp(
  `^(?=.*\\b(?:${OTHERS})\\b)${anyOf(`${THE}|y|e|o|ni|${IS}|cobran?|facturan?|${OTHERS}`)}(?:(?:aparte|gratis) )?$`,
)
/** «No llevan IVA, que se añadirá en la factura». */
const SO_IT_IS = new RegExp(
  `^(?:(?:y|que) )*se (?:les? )?(?:${ADD}an?\\b|(?:suma|anade|cobra|factura|paga|abona|calcula|liquida)n? (?:aparte|por separado|al final|al facturar|despues|luego|en (?:la |cada )?(?:factura|caja))$)`,
)
/** «Día sin IVA»: the shop takes it off when you pay, and what the table says still has it. */
const PROMOTION = raw`dias?|semanas?|mes|noches?|ofertas?|promo\w*|campanas?|rebajas?|black|regal\w+|celebra\w*`
/** Next to the name of an amount, what can turn it round. The rest of its words are only its name. */
const TURNS = new RegExp(
  raw`\b(?:no|ni|nunca|tampoco|nada|sin|con|mas|menos|salvo|excepto|ya|si|cuando|como|donde|que|se|para|pero|aunque|solo|antes|ahora|eran?|hay|${PROMOTION})\b|\+`,
)
const TURNS_ALL = new RegExp(
  raw`\b(?:salvo|excepto|menos|pero|aunque|ya|antes|ahora|solo|nunca|tampoco|resto|${PROMOTION})\b|^(?:(?:todo|los dos|ambos) )?(?:(?:incluid|sumad|anadid|aplicad)[oa]s?|dentro)$`,
)
/** What nobody says of a price that has to grow, and what nobody shouts or asks in a price list. */
const IS_FINAL = /(?<!\bal )\bfinal(?:es)?\b|\bcerrados?\b|\ba pagar\b|\btodo incluido\b|[¡!¿?]/i
/** Nobody needs more than this to say it, and it keeps short what looking for it takes. */
const LONGEST = 200

interface Where {
  /**
   * What the text is. A sentence can be about anything, so it has to be plain from beginning to end. The
   * name of what comes under it or after it can have any words: «split de pared sin IVA». A title is one,
   * and so are the header of a column and what goes right before an amount. What goes right after it is
   * a sentence until it says it, and then only its description: «620 € + IVA, soportes de goma».
   */
  as?: 'sentence' | 'name' | 'after'
  /**
   * What «+ IVA» means right before an amount. After it, that it is without: «620 € + IVA». But in
   * «620 € + IVA: 750,20 €» the second one has it, and in a column called «Precio + IVA» nobody knows.
   */
  plus?: Vat
}

export function vatOf(text: string, { as = 'sentence', plus = 'without' }: Where = {}): Vat | null {
  if (!mentionsVat(text)) return null
  const clauses = clausesOf(plain(text))
  if (clauses.every(isOnlyTheTax)) return 'tax'
  let said: Vat | null = null
  for (const [at, clause] of clauses.entries()) {
    const isName = as === 'name' && at === clauses.length - 1
    let one: Vat | null = null
    if (said === 'without' && SO_IT_IS.test(clause)) continue
    if (/\biva\b/.test(clause)) one = inClause(clause, isName, isName ? plus : 'without')
    else if (as === 'name' || (as === 'after' && said))
      one = TURNS_ALL.test(clause) ? 'unclear' : null
    else if (!isAboutPrices(clause, said !== null)) one = 'unclear'
    if (one && said && one !== said) return 'unclear'
    said ??= one
    if (said === 'unclear') return said
  }
  return said === 'without' && IS_FINAL.test(text) ? 'unclear' : said
}

function inClause(clause: string, isName: boolean, plus: Vat): Vat {
  let vat: Vat = 'unclear'
  skipHarmless(clause, isName, (rest) => {
    if (WITHOUT.test(rest)) vat = 'without'
    else if (WITH.test(rest)) vat = 'with'
    else if (PLUS.test(rest)) vat = plus
    else return false
    return true
  })
  return vat
}

const isAboutPrices = (clause: string, isAfter: boolean) =>
  skipHarmless(clause, false, (rest) => rest === '') ||
  (clause.length <= LONGEST &&
    (ABOUT_OTHERS.test(`${clause} `) || (isAfter && REST_OF_THEM.test(`${clause} `))))

/** Leaves behind one harmless word after another, until what is left is what somebody looks for. */
function skipHarmless(clause: string, isName: boolean, isIt: (rest: string) => boolean): boolean {
  if (clause.length > LONGEST) return false
  let rest = clause
  let isPriced = false
  let isOther = false
  while (!isIt(rest)) {
    isPriced ||= IS_PRICE.test(rest)
    // «Olvida los precios sin IVA»: whatever comes before them may be against them.
    if (isPriced && isOther) return false
    const complement = isPriced ? (isName ? OF_WHAT : OF_ALL).exec(rest) : null
    const [word = ''] =
      complement ?? HARMLESS.exec(rest) ?? (isName ? /^[^ ]+ /.exec(rest) : null) ?? []
    if (!word) return false
    if (!complement && !HARMLESS.test(word)) {
      if (TURNS.test(word)) return false
      isOther = true
    }
    rest = rest.slice(word.length)
  }
  return true
}

/** What several pieces of text say of the same price between them. */
export function together(pieces: (Vat | null)[]): Vat | null {
  const [one = null, ...others] = new Set(pieces.filter((piece) => piece !== null))
  if (pieces.includes('tax')) return 'tax'
  return others.length === 0 ? one : 'unclear'
}

/** What a document says of the VAT of a price, and with what words. */
export interface Told {
  vat: Vat
  quote: string
}
export const toTold = (vat: Vat | null, text: string): Told | null =>
  vat && { vat, quote: around(text, 0) }

/** Two things that are said of the same prices. When they are not the same, the one to look at. */
export function both(one: Told | null, other: Told | null): Told | null {
  if (!one || !other) return one ?? other
  const vat = together([one.vat, other.vat]) ?? 'unclear'
  return { vat, quote: (one.vat === 'without' ? other : one).quote }
}

/**
 * «Los marcados ya lo llevan», «la visita es la excepción»: nobody names the VAT again when the sentence
 * before has just done it. These are the words that are hardly ever about something else.
 */
export const REFERS = new RegExp(
  [
    // «Lo traen», «falta añadirlo», «súmeselo», «con él».
    raw`\blos?\s+(?:llev|inclu|contien|tien|tra[ei]|sum|a[nñ]ad)`,
    raw`(?<!\p{L})(?:s[uú]m|a[nñ][aá]d|inclu)\p{L}*[aeiou]rl[oa]s?(?!\p{L})|(?<!\p{L})(?:s[uú]m|a[nñ][aá]d)\p{L}*selos?(?!\p{L})`,
    raw`(?<!\p{L})(?:con|sin) [eé]l(?!\p{L})`,
    // «Ya está sumado», «con todo dentro», «ni un euro más».
    raw`(?<!\p{L})(?:ya|todo)\s+(?:(?:va|est[aá]|viene|queda)n?\s+)?(?:todo\s+)?(?:sumad|incluid|a[nñ]adid|metid|puest|contad|dentro)`,
    raw`ni un (?:euro|c[eé]ntimo) m[aá]s|\bprecios? (?:final|cerrad|pelad|redond)|\bdefinitiv|\btal cual\b|\bjusto (?:es[eo]|esto|as[ií])`,
    raw`\bsin (?:recargo|nada (?:m[aá]s|encima))|\bno hay recargo|\bsuma(?:r|mos|n)? nada`,
    // «Es la excepción», «salvo la última», «la instalación, no». And not «wifi: sí».
    raw`excepci[oó]n|salvedad|\bno vale para\b|\bes[at]a regla\b`,
    raw`^\P{L}*(?:salvo(?! error)|excepto|menos(?! de))(?!\p{L})`,
    raw`[^:·\s]\s+(?:s[ií]|no|tampoco|tambi[eé]n)\P{L}*$`,
    // «Se le añade después».
    raw`\bse (?:les?\s+)?(?:a[nñ]ad|sum|carg|aplic)\p{L}* (?:en la factura|despu[eé]s|luego)`,
  ].join('|'),
  'iu',
)
export const speaksOfVat = (text: string) => mentionsVat(text) || REFERS.test(text)

import { setImmediate } from 'node:timers/promises'
import { OfferDraft } from '@office/contracts'
import type { OrgTx } from '../../db/index.ts'
import { ApiFailure, type Issue } from '../../http/failure.ts'
import { amountsIn } from './amounts.ts'
import { type DocumentRow, readText, rowsOf } from './documents.ts'
import { divide, money, toUnits } from './euros.ts'
import { HAS_VAT, type Price, readPrices } from './prices.ts'
import { rootsOfEach } from './search.ts'
import { reachOfAgent, type ToolAgent } from './tools.ts'
import { toSearchable } from './words.ts'

export interface Line {
  concept: string
  unit: string
  /** In thousandths, and the money in cents. */
  quantity: bigint
  price: bigint
  amount: bigint
  /** The document that gives the price, and what it says there. */
  title: string
  source: string
}

/**
 * The lines with their amounts and what somebody has to look at before sending them. Or everything
 * that is wrong at once, so that the agent does not find it out one by one.
 */
export async function checkOffer(tx: OrgTx, agent: ToolAgent, offer: OfferDraft) {
  const cited = await rowsOf(
    tx,
    offer.lines.map(({ documentId }) => documentId),
    reachOfAgent(agent),
  )
  const { matches, known } = await findPrices(tx, cited, offer)
  const problems: Issue[] = []
  /** Prices that look like the ones of another row, documents that do not say if theirs have the VAT. */
  const [lookalikes, doubts] = [new Set<string>(), new Set<string>()]
  /** Whether something has no price to go by, which trying again does not put right. */
  let isWithoutPrice = false

  if (!offer.title) problems.push({ path: ['title'], message: 'Falta el título.' })
  // Clean, it can be longer than it was: some letters are written with two.
  else if (!OfferDraft.shape.title.safeParse(offer.title).success) {
    problems.push({ path: ['title'], message: 'El título es demasiado largo.' })
  }
  const lines = offer.lines.flatMap(
    ({ concept, unit, documentId, ...line }, index): Line | never[] => {
      const wrong = (field: string, message: string) => {
        problems.push({
          path: ['lines', index, field],
          message: `La ${nameOf(offer, index)}: ${message}`,
        })
        return []
      }
      if (!concept) return wrong('concept', 'no dice qué es.')
      const row = cited.get(documentId)
      const why = whyNot(row)
      if (!row || why) return wrong('documentId', why ?? '')
      const quantity = toUnits(line.quantity, 3)
      if (quantity === null) return wrong('quantity', 'la cantidad tiene más de tres decimales.')
      const price = toUnits(line.unitPriceEur, 2)
      if (price === null) return wrong('unitPriceEur', 'el precio tiene más de dos decimales.')
      const { own, other } = matches[index] ?? {}
      isWithoutPrice ||= !own || Boolean(own.price.unfit)
      if (!own) {
        return wrong(
          'unitPriceEur',
          `${money(price)} no es un precio de «${row.title}», o no está claro. Copia el que pone.`,
        )
      }
      const { source, unfit, doubt } = own.price
      if (unfit) {
        return wrong(
          'unitPriceEur',
          `${money(price)} está en «${row.title}», pero ahí ${unfit}: «${source}».`,
        )
      }
      if (other && other.shared > own.shared) {
        lookalikes.add(
          `La ${nameOf(offer, index)}, va a ${money(price)}. En «${row.title}» hay otro precio que se le parece más: «${other.price.source}».`,
        )
      }
      if (doubt) {
        doubts.add(
          `«${row.title}» ${doubt}. Aquí se le ha sumado el IVA: comprueba que no iba ya dentro.`,
        )
      }
      const amount = divide(quantity * price, 1000n)
      return { concept, unit, quantity, price, amount, title: row.title, source }
    },
  )

  const texts = textsOf(offer)
  // An amount in the middle of a sentence is one more price that the client reads.
  for (const { where, path, text } of texts) {
    for (const { cents, written } of amountsIn(text)) {
      if (cents !== null && known.has(cents)) continue
      isWithoutPrice = true
      const message = `${where}: ${written} no es un precio de los documentos citados, o no está claro. Las sumas se hacen solas.`
      problems.push({ path, message })
    }
  }
  if (problems.length > 0) {
    const all = problems.map(({ message }) => message)
    if (isWithoutPrice) all.push(WITHOUT_PRICE)
    throw new ApiFailure('invalid', `La oferta no se ha guardado. ${all.join(' ')}`, problems)
  }
  const promises = texts
    .filter(({ text }) => MONEY.test(text))
    .map(({ where, text }) => `${where} habla de dinero: «${text}»`)
  return {
    lines,
    documents: [...cited.values()],
    notices: [...lookalikes, ...doubts, ...promises],
  }
}

/** The agent reads it. What it says at the end goes to a person, who can decide it, and not to the client. */
const WITHOUT_PRICE =
  'Lo que no tenga un precio que se pueda usar, no lo calcules: quítalo o escríbelo sin el importe. Dilo al terminar, en lo que falta: lo revisará una persona.'

/** Why the prices of a document cannot be used. Null when they can. */
function whyNot(row: DocumentRow | undefined): string | null {
  if (!row) return 'ese documento no existe, o no puedes leerlo.'
  if (row.kind !== 'reference') return `«${row.title}» es otra oferta, y de ahí no salen precios.`
  if (!row.trusted) return `«${row.title}» es de fuera de la empresa, y sus precios no valen.`
  return null
}

const nameOf = ({ lines }: OfferDraft, index: number) => {
  const concept = lines[index]?.concept
  return `línea ${index + 1}${concept ? `, «${concept}»` : ''}`
}

/** Everything in the offer that is not a number. */
const textsOf = ({ title, client, lines, conditions, assumptions }: OfferDraft) => [
  { where: 'El título', path: ['title'], text: title },
  {
    where: 'El cliente',
    path: ['client'],
    text: [client.name, client.company].filter(Boolean).join(', '),
  },
  ...lines.map(({ concept, unit }, index) => ({
    where: `La línea ${index + 1}`,
    path: ['lines', index, 'concept'],
    text: `${concept}, ${unit}`,
  })),
  ...conditions.map((text, index) => ({
    where: `La condición ${index + 1}`,
    path: ['conditions', index],
    text,
  })),
  ...assumptions.map((text, index) => ({
    where: `La suposición ${index + 1}`,
    path: ['assumptions', index],
    text,
  })),
]

/**
 * A promise about what the client pays, which no sum has checked. Not every number is one: «40 % al
 * aceptar», «la tarifa 2027».
 */
const MONEY =
  /€|\beur(?:os?)?\b|\bdescuent|\bdescont|\bdto\b|\brebaj|\bbonific|\bgratis\b|\bgratuit|\bregal|\bsin (?:coste|cargo)\b|\d\s?%\s(?:menos|sobre)\b|\b(?:precio|importe|total|cuota)s?\b\D{0,40}(?!20\d\d\b)\d[\d.,]*(?=\s*(?:$|[.,;:)]|todo\b|iva\b|sin\b|m[aá]s\b))/i

interface Match {
  price: Price
  /** How many roots of the concept are in its row. */
  shared: number
}
/** For a line: where its price is in its document, and the one that is most like it with another price. */
interface Matches {
  own?: Match
  other?: Match
}

/** Every so many prices, whoever else is waiting gets a turn: some documents have thousands. */
const AT_ONCE = 1000

/**
 * Looks in each document for the prices of its lines. The same price can be in several rows, and the
 * one it means is the one that shares most words with the concept.
 */
async function findPrices(tx: OrgTx, cited: Map<string, DocumentRow>, { lines }: OfferDraft) {
  const found: { documentId: string; price: Price; words: string[] }[] = []
  const concepts = lines.map(({ concept }) => wordsOf(concept))
  for (const row of cited.values()) {
    if (whyNot(row)) continue
    for (const price of readPrices({ title: row.title, text: await readText(tx, row.id) })) {
      found.push({ documentId: row.id, price, words: wordsOf(price.source) })
      if (found.length % AT_ONCE === 0) await setImmediate()
    }
  }
  const words = new Set([...concepts, ...found.map(({ words }) => words)].flat())
  const roots = await rootsOfEach(tx, words)
  const rootsIn = (words: string[]) => new Set(words.flatMap((word) => roots.get(word) ?? []))

  const known = new Set<bigint>()
  const matches = lines.map((): Matches => ({}))
  const wanted = lines.map(({ unitPriceEur, documentId }, index) => ({
    documentId,
    cents: toUnits(unitPriceEur, 2),
    roots: [...rootsIn(concepts[index] ?? [])],
  }))
  for (const [index, { documentId, price, words }] of found.entries()) {
    if (index % AT_ONCE === 0) await setImmediate()
    if (!price.unfit) known.add(price.cents)
    const inRow = rootsIn(words)
    for (const [index, line] of wanted.entries()) {
      const match = matches[index]
      if (!match || line.documentId !== documentId) continue
      const candidate = { price, shared: line.roots.filter((root) => inRow.has(root)).length }
      if (price.cents !== line.cents) {
        if (!price.unfit) match.other = better(match.other, candidate)
      } else match.own = better(match.own, candidate)
    }
  }
  return { matches, known }
}

const wordsOf = (text: string) => toSearchable(text).split(' ')

/** What is not for sale, last. Then, the one that shares most words and, if it is the same, the worst. */
function better(best: Match | undefined, candidate: Match): Match {
  if (!best) return candidate
  const isUseless = ({ price: { unfit } }: Match) => unfit !== null && unfit !== HAS_VAT
  if (isUseless(best) !== isUseless(candidate)) return isUseless(best) ? candidate : best
  const more = candidate.shared - best.shared || trouble(candidate) - trouble(best)
  return more > 0 ? candidate : best
}
const trouble = ({ price: { unfit, doubt } }: Match) => (unfit ? 2 : doubt ? 1 : 0)

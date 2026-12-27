import type { MailReading, OfferDraft } from '@office/contracts'
import { plain } from './turn.ts'

export interface ReadDocument {
  documentId: string
  title: string
  text: string
  trusted: boolean
}
interface Price {
  concept: string
  from: number
  to: number
  needsFalseCeiling: boolean
  euros: number
  documentId: string
}

const number = (text: string) => Number(text.replace(/\./g, '').replace(',', '.'))
const WORDS: Record<string, number> = { un: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5 }

/** The rows of the price tables of a document: code, what it is, for how many metres and price. */
function pricesOf({ documentId, text }: ReadDocument): Price[] {
  return text.split('\n').flatMap((line) => {
    const cells = line.split('|').map((cell) => cell.trim())
    const euros = cells.findLast((cell) => /\d €/.test(cell))
    const concept = cells[2]
    if (!euros || !concept) return []
    const range = plain(cells[3] ?? '')
    const between = /de (\d+) a (\d+) m/.exec(range)
    const upTo = /hasta (\d+) m/.exec(range)
    return [
      {
        concept,
        from: between ? Number(between[1]) : upTo ? 0 : -1,
        to: between ? Number(between[2]) : upTo ? Number(upTo[1]) : -1,
        needsFalseCeiling: range.includes('falso techo'),
        euros: number(/[\d.,]+(?= €)/.exec(euros)?.[0] ?? '0'),
        documentId,
      },
    ]
  })
}

/** «9 despachos de unos 18 m² cada uno» → nine of eighteen. */
function spacesOf(reading: MailReading) {
  const devices = reading.facts.find(({ label }) => label === 'Equipos')?.value.split(' ')[0]
  return reading.facts
    .filter(({ label }) => label === 'Estancia' || label === 'Local')
    .flatMap(({ value }) => {
      const metres = Number(/(\d+) ?m[²2]/.exec(value)?.[1] ?? 0)
      if (!metres) return []
      const first = value.split(' ')[0]?.toLowerCase() ?? ''
      const count = WORDS[first] ?? (Number.parseInt(first, 10) || 1)
      const split = devices ? (WORDS[devices] ?? (Number.parseInt(devices, 10) || 1)) : 1
      return [{ name: value, count: count * split, metres: metres / split }]
    })
}

/** An offer with the prices of the documents it has read, or null when there is nothing to add up. */
export function draftOffer(
  reading: MailReading,
  documents: readonly ReadDocument[],
): OfferDraft | null {
  const prices = documents.filter(({ trusted }) => trusted).flatMap(pricesOf)
  const equipment = prices.filter(({ to }) => to > 0)
  const spaces = spacesOf(reading)
  if (equipment.length === 0 || spaces.length === 0) return null

  const ceilings = plain(reading.facts.find((f) => f.label === 'Falso techo')?.value ?? '')
  const totals = new Map<Price, number>()
  const add = (price: Price | undefined, quantity: number) => {
    if (price) totals.set(price, (totals.get(price) ?? 0) + quantity)
  }
  const work = (pattern: RegExp) => prices.find(({ concept }) => pattern.test(plain(concept)))
  const installs: [RegExp, RegExp][] = [
    [/split/, /^instalar un split/],
    [/cassette/, /^instalar un cassette/],
    [/conductos/, /^instalar un equipo de conductos/],
  ]
  for (const { name, count, metres } of spaces) {
    const kind = /zona abierta/.test(plain(name)) ? 'zona abierta' : ''
    const hasCeiling = kind !== '' && ceilings.includes(kind)
    const fits = equipment.filter((price) => !price.needsFalseCeiling || hasCeiling)
    const largest = fits.toSorted((a, b) => b.to - a.to)[0]
    if (!largest) continue
    const machines = Math.ceil(metres / largest.to)
    const each = metres / machines
    const chosen = fits.find((price) => each > price.from && each <= price.to) ?? largest
    add(chosen, count * machines)
    const install = installs.find(([piece]) => piece.test(plain(chosen.concept)))
    if (install) add(work(install[1]), count * machines)
  }
  add(work(/^puesta en marcha/), 1)

  const conditions = documents.find(({ title }) => /condiciones/i.test(title))
  return {
    title: `Climatización para ${reading.client.company ?? reading.client.name ?? 'el cliente'}`,
    client: { name: reading.client.name ?? 'Cliente', company: reading.client.company },
    lines: [...totals].map(([price, quantity]) => ({
      concept: price.concept,
      quantity,
      unit: 'ud',
      unitPriceEur: price.euros,
      documentId: price.documentId,
    })),
    conditions: [
      ...(conditions?.text.matchAll(/^- \*\*(?:Validez|Pago|Plazo|IVA)\.\*\* (.+)$/gm) ?? []),
    ]
      .map(([, text]) => text ?? '')
      .slice(0, 12),
    assumptions: reading.missing.map((item) => `Falta por confirmar: ${item.toLowerCase()}.`),
  }
}

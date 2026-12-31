import { brisaNorteDocuments } from '@office/testkit'
import { describe, expect, it } from 'vitest'
import { amountsIn } from '../../src/modules/knowledge/amounts.ts'
import { readPrices } from '../../src/modules/knowledge/prices.ts'

/** What a document gives as a price that can be in an offer. */
const fit = (text: string, title = 'Tarifa') =>
  [...readPrices({ title, text })].filter(({ unfit }) => !unfit)
/** In cents, each of them once. */
const pricesOf = (text: string, title?: string) => [
  ...new Set(fit(text, title).map(({ cents }) => Number(cents))),
]
const doubtsOf = (text: string, title?: string) => fit(text, title).map(({ doubt }) => doubt)
/** What happens to a price, in cents, when somebody puts it in an offer. */
function fateOf(text: string, cents: number, title?: string) {
  const found = fit(text, title).find((one) => Number(one.cents) === cents)
  if (!found) return 'turned down'
  return found.doubt ? 'sold with a notice' : 'sold'
}
/** The same for all the prices of a text. The ones that are missing are turned down. */
function split(text: string) {
  const all = pricesOf(text)
  const withFate = (fate: string) => all.filter((cents) => fateOf(text, cents) === fate)
  return { sold: withFate('sold'), noticed: withFate('sold with a notice') }
}
const sourcesOf = (text: string, euros: number) =>
  fit(text)
    .filter(({ cents }) => cents === BigInt(euros * 100))
    .map(({ source }) => source)

describe('a price written in a document', () => {
  it.each([
    ['Un split: 620 €', 620_00],
    ['Un split: 620€ por unidad', 620_00],
    ['Un split: 1.120 €', 1120_00],
    ['Un split: 1120 €', 1120_00],
    ['Un split: 1120,00 €', 1120_00],
    ['Un split: 1.120,50 €.', 1120_50],
    ['Un split: 620,5 €', 620_50],
    ['Un split: 620.50 €', 620_50],
    ['Un split: 1.120\u00a0€', 1120_00],
    ['Un split: 12.345,20 euros', 12345_20],
    ['Un split: 620 EUR', 620_00],
    ['Un split: € 620', 620_00],
    ['Un split: EUR 1.120,50, puesto en obra', 1120_50],
    ['Metro de tubería: 28 €/m', 28_00],
    ['Split de pared de 2,5 kW - 620 €', 620_00],
    ['Split de 2,5 kW, de 20 a 30 m², 740 €', 740_00],
    ['| BN-S25 | Split | 620 € |', 620_00],
  ])('is found in «%s»', (text, cents) => {
    expect(pricesOf(text)).toEqual([cents])
  })

  it.each([
    ['a thousand or one and a bit', 'Un split: 1,120 €'],
    ['one number or two', 'Split 3 620 €'],
    ['dots and commas that do not add up', 'Un split: 1.12.0 €, o 1120.000 €, o 12.34,5 €'],
    ['more than two decimals', 'Un split: 620,505 €'],
    ['a zero in front of the thousands', 'Un split: 0.620 €'],
    ['the old way of writing decimals', "Un split: 620'50 €"],
    ['a discount', 'Oferta de enero: -620 €, o −620 €'],
    ['about that much', 'Un split: ~620 €'],
    ['crossed out', 'Un split: ~~620 €~~'],
    ['a code', 'Referencia BN-620 €'],
    ['a range', 'Un split: 600-900 €. Otro: 600 € - 900 €. Otro: de 600 a 900 €.'],
    ['a range in words', 'Entre 600 y 900 €, o entre 600 € y 900 €, o de 600 € hasta 900 €'],
    ['thousands and millions', 'Facturación: 620 k€, 2 M€'],
    ['another currency', 'Un split: 620 $, 620 USD, 620 £'],
    ['no currency at all', 'Un split de 620 W, 28 m², 60 % y ref. 620'],
  ])('is not taken for granted when it can be %s', (_doubt, text) => {
    expect(pricesOf(text)).toEqual([])
  })
})

describe('a table', () => {
  const table = (header: string, ...rows: string[]) =>
    [header, header.replace(/[^|]+/g, ' --- '), ...rows].join('\n')

  it.each(['Precio', 'PVP', 'Importe', 'Precio (€)', 'Euros', 'PRECIO SIN IVA'])(
    'needs no currency in a column called «%s»',
    (name) => {
      const text = table(
        `| Código | Metros | ${name} |`,
        '| 2025 | 20 | 620 |',
        '| 2027 | 28 | 1.120,50 |',
        '| 12 | 60 | a consultar |',
      )
      expect(pricesOf(text)).toEqual([620_00, 1120_50])
    },
  )

  it.each(['Precio con IVA', 'PVP (IVA incluido)', 'Precio de coste', 'Precio de compra'])(
    'gives no price in a column called «%s», with its currency or without it',
    (name) => {
      const text = table(
        `| Equipo | ${name} | Precio |`,
        '| Uno | 750 € | 620 |',
        '| Dos | 410 | |',
      )
      expect(pricesOf(text)).toEqual([620_00])
    },
  )

  it.each(['Descuento', 'Margen (€)', 'Precio (USD)', 'Precio en miles de €'])(
    'gives no price in a column called «%s»',
    (name) => {
      expect(pricesOf(table(`| Equipo | ${name} |`, '| Uno | 620 |'))).toEqual([])
    },
  )

  it('can separate the thousands with a space, because the cell says that it is only one number', () => {
    const text = table('| Equipo | Precio |', '| Uno | 1 120 € |', '| Dos | 12 345,50 |')
    expect(pricesOf(text)).toEqual([1120_00, 12345_50])
  })

  it('keeps each number under its header, with bars inside a cell or with cells missing', () => {
    const text = table(
      '| Equipo | Metros | Precio |',
      '| Uno \\| dos | 28 | 620 |',
      '| Tres | 50 |',
    )
    expect(pricesOf(text)).toEqual([620_00])
  })

  it('ends where it ends: what comes next is not under its header', () => {
    const text = `${table('| Equipo | Precio |', '| Uno | 620 |')}\n\n| Metros | 28 |\n`
    expect(pricesOf(text)).toEqual([620_00])
  })

  it('without a header only gives what says it is money', () => {
    expect(pricesOf('| Uno | 28 | 620 € |\n| Dos | 50 | 740 |')).toEqual([620_00])
  })
})

describe('the VAT, which is added later', () => {
  const list = '| Equipo | Precio |\n| --- | --- |\n| Split de pared 2,5 kW | 750,20 € |\n'
  const under = (sentence: string) => `# Tarifa\n\n${sentence}\n\n${list}`
  /** The same sentence with a line break instead of each of its spaces, as a PDF would have it. */
  const broken = (sentence: string) =>
    [...sentence.matchAll(/ /g)].map(
      ({ index }) => `${sentence.slice(0, index)}\n${sentence.slice(index + 1)}`,
    )

  const INSIDE = [
    'Precios con IVA.',
    'IVA incluido.',
    'Los precios incluyen IVA.',
    'Los precios incluyen el IVA.',
    'Todos nuestros precios incluyen el IVA.',
    'Precios con el 21 % de IVA incluido.',
    'IVA del 21 % incluido.',
    'IVA (21 %) incluido en todos los precios.',
    'Impuestos incluidos.',
    'Precios finales, impuestos incluidos.',
    'I.V.A. incluido.',
    'Incluye IVA.',
    'Precios con un 21% de IVA.',
    'Precios con el 21 por ciento de IVA.',
    'IVA inc.',
    'Precios c/IVA.',
    'Todos los precios llevan IVA.',
    'El IVA ya está incluido.',
    'El IVA va dentro.',
    'IVA comprendido.',
    'IVA y portes incluidos.',
    'IVA incluido, portes no incluidos.',
    'IVA incluido salvo error.',
    'No incluye instalación, IVA incluido.',
    'IVA: incluido.',
    'IVA (incluido).',
    'IVA e instalación incluidos, transporte no incluido.',
    'Precios con IGIC.',
    'VAT included.',
  ]

  it.each(INSIDE)('is not added twice when a document says «%s»', (sentence) => {
    expect(pricesOf(under(sentence))).toEqual([])
    expect(pricesOf(`${list}\n* ${sentence}\n`)).toEqual([])
    expect(pricesOf(`# Tarifa. ${sentence}\n\n## Equipos\n\n${list}`)).toEqual([])
    expect(pricesOf(`# Tarifa\n\n${list}\n## Notas\n\n${sentence}\n`)).toEqual([])
    expect(pricesOf(list, `Tarifa. ${sentence}`)).toEqual([])
  })

  // Nobody says it in just one way, and these have it. Each of them is one that somebody would write.
  const PUZZLING = [
    'El importe que ves es el que pagas: el IVA ya va contado.',
    'Precio final, sin más impuestos.',
    'Precio final, sin IVA que añadir.',
    'Precio cerrado: ni IVA ni portes aparte.',
    'Precio sin sorpresas ni IVA aparte.',
    'Sin IVA oculto.',
    'Sin necesidad de añadir el IVA.',
    'No hay que sumar el IVA, ya está incluido el IVA.',
    'No hay que sumar portes ni IVA.',
    'No se cobra IVA aparte.',
    'El IVA no se cobra aparte.',
    'El IVA se suma ya en estos precios.',
    'A estos precios ya se les ha sumado el IVA.',
    'Precio + IVA incluido.',
    'Precio más IVA, incluido.',
    'Precios más IVA incluidos.',
    'Precios sin portes e IVA incluido.',
    'No incluye portes y el IVA está incluido.',
    'Excluidos los portes y el IVA incluido.',
    'Precios después de sumar el IVA.',
    'Olvídate de sumar el IVA.',
    'Celebramos el día sin IVA.',
    '¡3 días sin IVA!',
    '¡Precios sin IVA!',
    'Precios sin IVA solo para empresas; el resto, con IVA.',
    'Los precios sin IVA los tienes en la otra tarifa.',
    'Pregunta por los precios sin IVA.',
    'Precio sin IVA: consúltanos.',
    'Si quieres el precio sin IVA, divide entre 1,21.',
    'Las empresas compran, sin IVA, en otra tienda.',
    'Canarias, Ceuta y Melilla: sin IVA.',
    'Los precios anteriores eran sin IVA; estos no.',
    'Precios sin IVA, menos los de esta tabla.',
    'No trabajamos con precios sin IVA.',
    '¿Más IVA? No, ya está incluido.',
    'Precios sin IVA. Los de abajo ya lo llevan.',
    'Precios sin IVA. Los de esta lista, sí.',
    'Precios sin IVA. Salvo los de esta lista.',
    'Precios sin IVA. Los marcados, con él.',
    'Los portes se facturan aparte, sin IVA.',
    'Los precios de instalación no llevan IVA.',
    '(1) IVA no incluido.',
    '¹ Sin IVA.',
  ]

  it.each(PUZZLING)('is never added in silence when it says «%s»', (sentence) => {
    const places = [
      under(sentence),
      `${list}\n- Garantía de tres años.\n- ${sentence}\n`,
      `# Tarifa\n\n${list}\n## Notas\n\n${sentence}\n`,
      `# Tarifa\n\n## Empresas\n\nPrecios sin IVA.\n\n| Split | 620 € |\n\n## Tienda\n\n${sentence}\n\n${list}`,
    ]
    for (const text of places) expect(fateOf(text, 750_20)).not.toBe('sold')
  })

  it.each([
    'Tarifa con IVA',
    'Tarifa de la tienda. Precios finales, sin más impuestos',
    'Precio + IVA incluido',
    '¡Precios sin IVA!',
    'Día sin IVA',
    'Ofertas de la semana, sin IVA',
    'Precios antes sin IVA, ahora con todo',
    'Tarifa que ya no va sin IVA',
  ])('is never added in silence under the title «%s»', (title) => {
    expect(fateOf(list, 750_20, title)).not.toBe('sold')
    expect(fateOf(`# ${title}\n\n${list}`, 750_20)).not.toBe('sold')
  })

  it('is never added in silence because of where a line ends', () => {
    const silent = [...INSIDE, ...PUZZLING]
      .flatMap(broken)
      .filter((sentence) => fateOf(under(sentence), 750_20) === 'sold')
    expect(silent).toEqual([])
  })

  const OUTSIDE = [
    'Precios sin IVA.',
    'Precios en euros, sin el IVA.',
    'Todos los precios de esta tarifa se entienden sin IVA.',
    'Precios válidos en la península, sin IVA.',
    'Precios por unidad y sin IVA.',
    'Precios sin incluir el IVA.',
    'Precios sin impuestos.',
    'Precios s/IVA.',
    'IVA no incluido.',
    'IVA (21 %) no incluido.',
    'IVA del 21 % no incluido.',
    'IVA no comprendido.',
    'El IVA no está incluido.',
    'El IVA no está incluido en los precios.',
    'Los precios no incluyen el IVA.',
    'Los precios no llevan IVA.',
    'Los precios no llevan incluido el IVA.',
    'No incluye portes ni IVA.',
    'Incluye portes pero no IVA.',
    'IVA aparte.',
    'IVA excluido.',
    'Precios antes de impuestos.',
    'Precios + IVA.',
    'Precios más el 21 % de IVA.',
    'A estos precios hay que sumarles el IVA.',
    'Falta añadir el IVA.',
    'Se les aplicará el IVA vigente.',
    'Estos precios se incrementarán con el IVA vigente.',
    'El IVA se añade al final.',
    'El IVA se factura aparte.',
    'IVA: no incluido.',
    'No incluye: IVA, portes ni montaje.',
    'Precios sin IVA incluido.',
    'Precios sin IVA, portes incluidos.',
    'Portes incluidos, sin IVA.',
    'Precios más IVA, incluida la instalación.',
    'Precios sin IVA, no incluyen la instalación.',
    'Los precios no llevan IVA, que se añadirá en la factura.',
    'Precios sin IVA salvo error tipográfico.',
    'Condiciones: pago a 30 días, portes incluidos, IVA excluido.',
    'Nota: los importes son la base imponible.',
  ]

  it.each(OUTSIDE)('is added, without any doubt, when it says «%s»', (sentence) => {
    expect(fateOf(under(sentence), 750_20)).toBe('sold')
    expect(fateOf(`${list}\n* ${sentence}\n`, 750_20)).toBe('sold')
    expect(fateOf(`# Tarifa\n\n${list}\n## Notas\n\n${sentence}\n`, 750_20)).toBe('sold')
  })

  it.each([
    'Tarifa 2027 sin IVA',
    'Tarifa 2027 (sin IVA)',
    'Tarifa de instalación para comunidades, IVA no incluido',
    'Precios para empresas. IVA aparte',
    'Lista de precios + IVA',
  ])('is added, without any doubt, under the title «%s»', (title) => {
    expect(fateOf(list, 750_20, title)).toBe('sold')
    expect(fateOf(`# ${title}\n\n${list}`, 750_20)).toBe('sold')
  })

  it('does not turn down a good price list because of where a line ends', () => {
    const lost = OUTSIDE.flatMap(broken).filter(
      (sentence) => fateOf(under(sentence), 750_20) === 'turned down',
    )
    expect(lost).toEqual([])
  })

  it.each<[string, string, string]>([
    ['says nothing', '', 'no dice si sus precios llevan IVA'],
    ['only says the rate', '| Nota |\n| --- |\n| IVA 21 % |', 'no dice si sus precios llevan IVA'],
    [
      'talks about it and does not say it',
      'El tipo de IVA es el general.',
      'dice «El tipo de IVA es el general»',
    ],
    [
      'explains how to add it',
      'Precios sin IVA. Para saber el precio con IVA, suma el 21 %.',
      'dice «Para saber el precio con IVA, suma el 21 %»',
    ],
    [
      'says that invoices have it',
      'Precios en euros, sin IVA. Las facturas se emiten con IVA.',
      'dice «Las facturas se emiten con IVA»',
    ],
    ['is in another language', 'Preus sense IVA.', 'dice «Preus sense IVA»'],
    ['denies it', 'No hay que sumar el IVA.', 'dice «No hay que sumar el IVA»'],
    [
      'says it of something else',
      'La visita: 60 €, IVA incluido.',
      'solo dice «La visita: 60 €, IVA incluido»',
    ],
    [
      'is only going to talk about it',
      '## Precios sin IVA\n\nPídelos en la tienda.\n\n## Equipos',
      'dice «Precios sin IVA», pero en otro apartado',
    ],
    [
      'says it of another list',
      '## Empresas, sin IVA\n\n| Split | 620 € |\n\n## Tienda',
      'dice «Empresas, sin IVA», pero en otro apartado',
    ],
    [
      'says it of all, and a title says that some have more',
      'Precios sin IVA.\n\n## Particulares',
      'dice «Particulares»',
    ],
    [
      'talks about other taxes',
      'No incluye impuestos municipales.',
      'dice «No incluye impuestos municipales»',
    ],
  ])('is added, and somebody has to look at it, when a document %s', (_what, says, doubt) => {
    const text = `# Tarifa\n\n${says}\n\n${list}`
    expect(pricesOf(text)).toContain(750_20)
    expect(fit(text).at(-1)?.doubt).toBe(doubt)
  })

  it('is what its own section says, when each one says something', () => {
    const text = `# Tarifa

## Empresas, sin IVA

| Equipo | Precio |
| --- | --- |
| Split | 620 € |

## Particulares, IVA incluido

### De pared

| Equipo | Precio |
| --- | --- |
| Split | 750,20 € |
`
    expect(pricesOf(text)).toEqual([620_00])
    expect(doubtsOf(text)).toEqual([null])
  })

  it.each<[string, string, number[], number[]]>([
    [
      'in the line on top of each one',
      'Para empresas (sin IVA):\n- Split: 620 €\n- Mando: 30 €\n\nPara particulares (con IVA):\n- Split: 750,20 €',
      [620_00, 30_00],
      [],
    ],
    [
      'in a sentence of that line',
      'Lista A, equipos. Llevan el IVA dentro.\n- Split: 750,20 €\n\nLista B, montaje. Falta sumarles el IVA.\n- Split: 290 €',
      [290_00],
      [],
    ],
    [
      'on top of tables',
      'Equipos, IVA incluido:\n\n| Split | 750,20 € |\n\nMano de obra, IVA no incluido:\n\n| Split | 290 € |',
      [290_00],
      [],
    ],
    [
      'and only on top of the first one',
      'Para empresas (sin IVA):\n- Split: 620 €\n\nEn la tienda:\n- Split: 750,20 €',
      [620_00],
      [750_20],
    ],
    [
      'and the first one ends where somebody says something else',
      'Para empresas (sin IVA):\n- Split: 620 €\n\nLa instalación se cobra así.\n\n| Montaje | 290 € |',
      [620_00],
      [290_00],
    ],
    [
      'for all, and one is for people who pay it with everything',
      'Precios sin IVA.\n\nEmpresas:\n- Split: 620 €\n\nParticulares:\n- Split: 750,20 €',
      [620_00],
      [750_20],
    ],
    [
      'for all, and something after them says otherwise',
      'Precios sin IVA.\n- Split: 620 €\n\nOtros:\n- Mando: 30 €\n\nLos anteriores ya llevan el IVA.',
      [],
      [620_00, 30_00],
    ],
    [
      'for all, and it is no name of what comes under it',
      'Portes aparte, sin IVA\n- Split: 620 €',
      [],
      [620_00],
    ],
  ])(
    'is what each list says when there are several without titles: %s',
    (_where, text, sold, noticed) => {
      expect(split(text)).toEqual({ sold, noticed })
    },
  )

  it.each<[string, string, number[], number[]]>([
    [
      'one for each mark',
      '- Limonero: 36,30 € *\n- Sustrato: 140 € **\n\n\\* IVA incluido.\n\\*\\* IVA no incluido.',
      [140_00],
      [],
    ],
    [
      'with numbers',
      'Tapizar una silla: 40 € ¹\nUn cojín: 30,25 € ²\n\n¹ Sin IVA.\n² IVA incluido.',
      [40_00],
      [],
    ],
    [
      'in a table',
      'Precios sin IVA.\n\n| Silla | 40 € |\n| Cojín | 30,25 € (1) |\n\n(1) IVA incluido.',
      [40_00],
      [],
    ],
    [
      'next to the name',
      'Precios sin IVA.\n\n| Silla | 40 € |\n| Cojín* | 30,25 € |\n\n\\* Ya lo lleva.',
      [40_00],
      [30_25],
    ],
    [
      'of the whole column',
      '| Trabajo | Precio* |\n| --- | --- |\n| Abrir | 100 € |\n\n\\* IVA no incluido.',
      [100_00],
      [],
    ],
    [
      'and it can say something else, that somebody has to read before using the price',
      'Precios sin IVA.\n\n- Silla: 40 €\n- Junta: 3,63 €*\n\n\\* Se cobra así en el mostrador.',
      [40_00],
      [3_63],
    ],
    [
      'and it can be only about what else has to be paid',
      'Precios sin IVA.\n\n- Silla: 40 €*\n\n\\* Transporte no incluido.',
      [40_00],
      [],
    ],
    [
      'and it can be about the thing, and not about its price',
      'Precios sin IVA.\n\n- Silla*: 40 €\n\n\\* En blanco y en negro.',
      [40_00],
      [],
    ],
    [
      'whose mark has been lost, so it could be of any of them',
      'Silla: 40 €\nCojín: 30,25 €\n\n(1) Sin IVA.',
      [],
      [40_00, 30_25],
    ],
  ])(
    'is what the note at the foot says of the prices with its mark: %s',
    (_what, text, sold, noticed) => {
      expect(split(text)).toEqual({ sold, noticed })
    },
  )

  it('is quoted with its note', () => {
    const text = 'Precios sin IVA.\n\n- Junta: 3,63 €*\n\n\\* Se cobra así en el mostrador.'
    expect(doubtsOf(text)).toEqual(['dice «\\* Se cobra así en el mostrador»'])
  })

  // The exception to what is said for all hardly ever names it again.
  it.each([
    'La visita ya lo lleva.',
    'En la visita ya está sumado.',
    'En la visita hay que restarlo o añadirlo, según el caso.',
    'La visita es la excepción.',
    'Salvo la visita.',
    'La visita, no.',
    'La visita, con todo incluido.',
    'La visita se cobra tal cual.',
  ])('is in doubt when something else is an exception: «%s»', (exception) => {
    for (const all of ['Precios sin IVA.', 'Precios con IVA.']) {
      const text = `${all}\n\n- Split: 620 €\n- Visita: 60,50 €\n\n${exception}\n`
      expect(split(text)).toEqual({ sold: [], noticed: [620_00, 60_50] })
    }
  })

  it.each([
    'Garantía de tres años.',
    'Wifi: sí. Bomba de calor: no.',
    'Los portes se cobran aparte.',
    'Menos de 20 m² no necesitan proyecto.',
    'Salvo error tipográfico.',
    'Los equipos ya están en el almacén.',
    'Instalación básica incluida en la península.',
  ])('is in no doubt because of something that has nothing to do with it: «%s»', (other) => {
    const text = `Precios sin IVA.\n\n- Split: 620 €\n- Visita: 60 €\n\n${other}\n`
    expect(split(text)).toEqual({ sold: [620_00, 60_00], noticed: [] })
  })

  /** What is sold in silence and what is sold with a notice. The rest is turned down. */
  it.each<[string, number[], number[]]>([
    ['Un split: 620 € + IVA', [620_00], []],
    ['Un split: 620 € más el 21 % de IVA', [620_00], []],
    ['Un split: 620 €/ud. + IVA', [620_00], []],
    ['Una sala: 290 € por jornada más IVA', [290_00], []],
    ['Un split: 620 €, IVA no incluido', [620_00], []],
    ['Un split: 620 € + IVA. IVA no incluido.', [620_00], []],
    ['Un split: 620 € el de pared, sin IVA', [620_00], []],
    ['Precio sin IVA: 620 €', [620_00], []],
    ['Split de pared sin IVA: 620 €', [620_00], []],
    ['Precio sin IVA\n620 €', [620_00], []],
    ['Un split: 620 €\n+ IVA', [620_00], []],
    ['Sin IVA: 620 €. Con IVA: 750,20 €.', [620_00], []],
    ['Un split: 620 € sin IVA, 750,20 € con IVA', [620_00], []],
    ['Un split: 620 € + IVA (750,20 €)', [620_00], []],
    ['Un split: 620 € + IVA = 750,20 €', [620_00], []],
    ['Un split: 620 € (sin IVA) o 750,20 € (con IVA)', [620_00], []],
    ['Precios sin IVA: split 620 €, cassette 1.980 €', [620_00, 1980_00], []],
    ['Split 620 € + IVA, cassette 1.980 € + IVA', [620_00, 1980_00], []],
    ['Un split: 750,20 €, IVA incluido', [], []],
    ['Un split: 750,20 €. IVA incluido.', [], []],
    ['El split sale a 750,20 €, impuestos incluidos.', [], []],
    ['Un split: 750,20 € (IVA dentro)', [], []],
    ['IVA: 130,20 €', [], []],
    ['Se suman 130,20 € de IVA', [], []],
    ['Un split: 620 €. No hay que sumar el IVA.', [], [620_00]],
    ['Un split: 620 €, no hay que sumar el IVA', [], [620_00]],
    ['Un split: 620 €. Sumando el IVA, 750,20 €.', [], [620_00, 750_20]],
    ['Un split: 620 € + IVA, con soportes de goma', [620_00], []],
    ['Un split: 620 € + IVA, ya sumado', [], [620_00]],
    ['Un split: 750,20 € con IVA (620 € sin él)', [], [620_00]],
    ['Precios sin IVA. El mando: 30,25 € (ya lo lleva)', [], [30_25]],
    ['Un split: 620 €, IVA 21 %', [], [620_00]],
    ['Un split: 620 € (750,20 € con IVA)', [], [620_00]],
    ['Un split: 620 € + IVA, es decir, 750,20 €', [620_00], [750_20]],
    ['Un split: 620 € sin IVA, 750,20 €', [620_00], [750_20]],
    ['Un split: 750,20 €, para empresas 620 €, sin IVA', [620_00], [750_20]],
    ['Un split: 750,20 €, para empresas, sin IVA', [], [750_20]],
    ['Precio + IVA: 750,20 €', [], [750_20]],
    ['Olvida los precios sin IVA: 750,20 €', [], [750_20]],
  ])('is looked for next to each amount: «%s»', (text, sold, noticed) => {
    expect(split(text)).toEqual({ sold, noticed })
  })

  it('of one price says nothing of the others', () => {
    const text = '- Un split: 620 €. IVA no incluido.\n- La revisión: 78,65 €.'
    expect(split(text)).toEqual({ sold: [620_00], noticed: [78_65] })
  })

  it.each<[string, string[], number[], number[]]>([
    [
      'the header of a column',
      ['| Equipo | Precio sin IVA | Con IVA |', '| Split | 620 € | 750,20 € |'],
      [620_00],
      [],
    ],
    [
      'only the header of the other column',
      ['| Equipo | Precio | Con IVA |', '| Split | 620 € | 750,20 € |'],
      [],
      [620_00],
    ],
    [
      'cut short',
      ['| Equipo | Sin IVA | IVA inc. |', '| Split | 620 € | 750,20 € |'],
      [620_00],
      [],
    ],
    ['+ IVA', ['| Equipo | Precio + IVA |', '| Split | 620 € |'], [620_00], []],
    ['+ 21 % IVA', ['| Equipo | Precio + 21 % IVA |', '| Split | 620 € |'], [620_00], []],
    [
      '+ IVA, next to another price',
      ['| Equipo | Precio sin IVA | Precio + IVA |', '| Split | 620 € | 750,20 € |'],
      [620_00],
      [750_20],
    ],
    ['c/IVA', ['| Equipo | Precio c/IVA |', '| Split | 750,20 € |'], [], []],
    ['antes de IVA', ['| Equipo | Precio antes de IVA |', '| Split | 620 € |'], [620_00], []],
    [
      'the sum of the rest',
      ['| Equipo | Base imponible | IVA | Total |', '| Split | 620 € | 130,20 € | 750,20 € |'],
      [620_00],
      [],
    ],
    [
      'the name of a row',
      ['| Dato | Valor |', '| IVA | 130,20 € |', '| Precio con IVA | 750,20 € |'],
      [],
      [],
    ],
    ['a note', ['| Equipo | Precio | Nota |', '| Split | 750,20 € | IVA incluido |'], [], []],
    ['yes', ['| Equipo | Precio | IVA incluido |', '| Split | 750,20 € | Sí |'], [], []],
    ['no', ['| Equipo | Precio | IVA incluido |', '| Split | 620 € | No |'], [620_00], []],
    [
      'its own column',
      [
        '| Equipo | Precio | IVA |',
        '| Uno | 620 € | no incluido |',
        '| Dos | 750,20 € | incluido |',
      ],
      [620_00],
      [],
    ],
    ['the cell', ['| Equipo | Precio |', '| Split | 750,20 € (IVA incl.) |'], [], []],
    [
      'two things at once',
      ['| Equipo | Precio sin IVA | Nota |', '| Split | 750,20 € | IVA incluido |'],
      [],
      [750_20],
    ],
  ])('is looked for in a table wherever it says it: %s', (_where, rows, sold, noticed) => {
    const [header = '', ...rest] = rows
    const line = header.replace(/[^|]+/g, ' --- ')
    expect(split([header, line, ...rest].join('\n'))).toEqual({ sold, noticed })
  })

  it('may be only in one of two prices that are side by side, whatever the document says', () => {
    const text = [
      'Precios sin IVA.',
      '',
      '| Equipo | Precio | Precio final |',
      '| --- | --- | --- |',
      '| Split | 620 € | 750,20 € |',
    ].join('\n')
    expect(split(text)).toEqual({ sold: [620_00], noticed: [750_20] })
  })

  it('is not in doubt when a row or its column says it, whatever the document says', () => {
    const text = [
      'Precios con IVA.',
      '',
      '| Dato | Precio (IVA 21 % no incluido) | Nota |',
      '| --- | --- | --- |',
      '| Uno | 620 | |',
      '',
      '| Dato | Valor |',
      '| --- | --- |',
      '| Precio sin IVA | 740 € |',
      '| Dos | 60 € |',
    ].join('\n')
    expect(split(text)).toEqual({ sold: [620_00, 740_00], noticed: [] })
  })

  it('is of everybody when a table says it in a line of its own', () => {
    const table = (first: string, last: string) =>
      `| ${first} | | |\n| --- | --- | --- |\n| BN-S25 | Split | 750,20 € |\n| ${last} | | |\n`
    expect(pricesOf(table('Precios con IVA', ''))).toEqual([])
    expect(pricesOf(table('Tarifa', 'IVA del 21 % incluido'))).toEqual([])
    expect(doubtsOf(table('Tarifa', 'Precios sin IVA'))).toEqual([null])
  })

  it('is only of its row when the row has a price', () => {
    const text =
      '| Concepto | Importe |\n| --- | --- |\n| Split | 620 € |\n| Con el IVA | 750,20 € |\n'
    expect(pricesOf(text)).toEqual([620_00])
  })

  it('has a column for its rate in many lists, which does not say if prices have it', () => {
    const text = '| Código | Precio | IVA |\n| --- | --- | --- |\n| BN-S25 | 620,00 | 21 % |\n'
    expect(pricesOf(text)).toEqual([620_00])
    expect(doubtsOf(text)).toEqual(['no dice si sus precios llevan IVA'])
  })

  it('does not rule out the ones that say that they are without it', () => {
    const text = [
      'Precios con IVA salvo que se diga otra cosa.',
      '',
      '| Equipo | Sin IVA (€) | Con IVA (€) |',
      '| --- | --- | --- |',
      '| Uno | 620 | 750,20 |',
      '',
      'La visita: 60 €, sin IVA.',
      'La revisión: 65 €.',
    ].join('\n')
    expect(split(text)).toEqual({ sold: [620_00, 60_00], noticed: [] })
  })
})

describe('money that is not what something is sold for', () => {
  it.each([
    'Precio de coste: 410 €',
    'Nos cuesta 410 € y se vende a otro precio.',
    'Precio de compra del split: 410 €',
    'Se lo compramos al proveedor por 410 €',
    'A precio de costo: 410 €',
    'Precio para distribuidores: 410 €',
    'Precio proveedor: 410 €',
    'Precio fabricante: 410 €',
    'Precios de compra:\n- Split: 410 €',
    'Señal: 300 €',
    'Con un depósito de 300 €',
    'Split de pared: 410 €, precio de coste',
    'Split de pared: 410 € (coste)',
    'Venta y coste: 620 € y 410 €',
    'Precio y coste: 620 € y 410 €',
    '410 € y 620 € (coste y venta)',
    'Coste: 410 €, 450 € y 500 €, según el modelo',
    'Fianza: 300 € o 400 €',
    '50 € de ahorro al mes',
    'Ahorra hasta 50 € al mes',
    'Pedido de 500 € como mínimo',
    'Suma 1.240 € en total',
    'Total de la obra: 18.450 €',
    'Si el pedido supera los 500 €, los portes son gratis',
    'A partir de 10 unidades, 590 €',
    'El split, 590 €, a partir de 10 unidades',
    'Desde 10 unidades: 590 €',
    '50 € menos si se recoge en la tienda',
    'Con cada split, 10 € de regalo',
    'Se exige un mínimo de 500 €',
    'El pedido mínimo es de 500 €',
    '| Equipo | | Precio |\n| --- | --- | --- |\n| Split | desde | 620 € |',
    '410 € de coste',
    'Descuento máximo: 100 € por obra',
    'Se descuentan 50 € si paga por adelantado',
    'Con 50 € de descuento',
    'Margen mínimo por equipo: 180 €',
    'Penalización por retraso: 50 € al día',
    'Fianza: 300 €',
    'Se piden 300 € de fianza',
    'Pedido mínimo: 500 €',
    'Portes gratis en pedidos de más de 500 €',
    'A partir de 3.000 € lo firma Dirección',
    'Hasta 3.000 € no hace falta permiso',
    'Desde 620 €',
    'Desde solo 620 €',
    'El precio de 2025 era 590 €',
    '| Concepto | Valor |\n| --- | --- |\n| Precio de coste | 410 € |',
    '| Equipo | Tipo | Valor |\n| --- | --- | --- |\n| Split | Coste | 410 € |',
    '| Concepto | Precio |\n| --- | --- |\n| A partir de 10 unidades | 590 € |',
    '| Concepto | Precio |\n| --- | --- |\n| Split | a partir de 10 unidades | 590 € |',
    '| Concepto | Importe |\n| --- | --- |\n| Pedido mínimo | 500 € |',
    '| Concepto | Importe |\n| --- | --- |\n| Total | 1.240 € |',
    '| Concepto | Importe |\n| --- | --- |\n| ANTES | 900 € |',
    '| Equipo | Precio |\n| --- | --- |\n| Split | 410 € (coste) |',
    '| Equipo | Precio |\n| --- | --- |\n| Split | desde 620 € |',
    '| Equipo | Margen | Rappel |\n| --- | --- | --- |\n| Split | 34 % | 45 € |',
    '| Equipo | Fianza |\n| --- | --- |\n| Andamio | 300 € |',
    '| Equipo | Precio desde |\n| --- | --- |\n| Split | 620 |',
    '## Costes\n\n### Splits\n\n| Equipo | Precio |\n| --- | --- |\n| Split | 410 € |',
  ])('is no price: «%s»', (text) => {
    expect(pricesOf(text)).toEqual([])
  })

  it('is no price in a document that is called like that', () => {
    const text = '| Equipo | Precio |\n| --- | --- |\n| Split | 410 € |'
    expect(pricesOf(text, 'Costes de compra 2027')).toEqual([])
  })

  it.each<[string, number[]]>([
    ['Split de pared: coste 410 €, venta 620 €', [620_00]],
    ['Split de pared: 620 € de venta y 410 € de coste', [620_00]],
    ['Antes 900 €, ahora 620 €', [620_00]],
    ['Distribuidor de 4 salidas: 45 €', [45_00]],
    ['Distribuidor oficial de la marca\nSplit de pared: 620 €', [620_00]],
    ['Depósito de agua: 620 €', [620_00]],
    ['La visita cuesta 60 € si no hay garantía ni contrato. Se avisa antes.', [60_00]],
    ['El plazo es de tres semanas a partir de la firma. La visita cuesta 60 €.', [60_00]],
    ['Potencia máxima 5 kW: 1.120 €', [1120_00]],
    ['Hasta 20 m²: 620 €', [620_00]],
    ['Para salas a partir de 20 m²: 620 €', [620_00]],
    ['Superficie total 90 m²: 1.980 €', [1980_00]],
    ['Split de 620 €, 740 € o 1.120 €', [620_00, 740_00, 1120_00]],
    ['Si se avisa antes, la visita cuesta 60 €', [60_00]],
    ['| Servicio | Precio |\n| --- | --- |\n| Revisión antes del verano | 60 € |', [60_00]],
    ['| Equipo | Precio |\n| --- | --- |\n| Potencia total 5 kW | 1.120 € |', [1120_00]],
    [
      '| Concepto | Valor |\n| --- | --- |\n| Precio de coste | 410 € |\n| Precio de venta | 620 € |',
      [620_00],
    ],
    [
      '| Código | Equipo | Para | Precio |\n| --- | --- | --- | --- |\n| BN-S25 | Split | a partir de 20 m² | 620 € |',
      [620_00],
    ],
    [
      '| Equipo | Precio | Nota |\n| --- | --- | --- |\n| Split | 620 € | Descuento a partir de 10 |',
      [620_00],
    ],
    [
      '| Equipo | Tarifa 2026 | Tarifa 2027 |\n| --- | --- | --- |\n| Split | 590 € | 620 € |',
      [620_00],
    ],
  ])('does not take away the price that is next to it: «%s»', (text, prices) => {
    expect(pricesOf(text)).toEqual(prices)
  })

  it.each([
    ['Kit de ahorro de agua', 35],
    ['Tarjeta regalo', 50],
    ['Descontaminación del circuito', 90],
    ['Envío contra reembolso', 5],
    ['Limpieza total de filtros', 35],
    ['Split de máxima eficiencia', 900],
    ['Precio por hora, con un máximo de 3 personas', 45],
    ['Billete desde Madrid', 25],
    ['Costura y arreglos', 12],
    ['Compresor de aire', 340],
    ['Alquiler de la sala', 60],
  ])('does not take away what is called in a similar way: «%s»', (name, euros) => {
    const cents = [euros * 100]
    expect(pricesOf(`${name}: ${euros} €`)).toEqual(cents)
    expect(pricesOf(`${name}, ${euros} € cada vez, mínimo 2 horas (fianza: 300 €)`)).toEqual(cents)
    expect(pricesOf(`| Servicio | Precio |\n| --- | --- |\n| ${name} | ${euros} |`)).toEqual(cents)
  })

  it('says why, with its own words, so that nobody copies it again', () => {
    const [cost] = readPrices({ title: 'Ficha', text: 'Precio de coste: 410 €' })
    expect(cost).toMatchObject({
      source: 'Precio de coste: 410 €',
      unfit: 'no es un precio de venta, o no está claro que lo sea',
    })
    const [vat] = readPrices({ title: 'Ficha', text: 'Un split: 750,20 €, IVA incluido' })
    expect(vat?.unfit).toBe('ya lleva el IVA')
  })
})

describe('the documents of Brisa Norte', () => {
  const read = (title: string) => {
    const document = brisaNorteDocuments.find((one) => one.title.startsWith(title))
    return fit(document?.text ?? '', document?.title)
  }

  it('give all their prices, and the price list leaves no doubt about the VAT', () => {
    const prices = read('Tarifa 2027')
    expect(prices.map(({ cents }) => Number(cents) / 100)).toEqual([
      620, 740, 1120, 1980, 2650, 1540, 2380, 290, 480, 950, 28, 135, 320, 75, 240,
    ])
    expect(prices.every(({ doubt }) => doubt === null)).toBe(true)
    expect(read('Averías').map(({ cents }) => cents)).toEqual([60_00n])
    expect(read('Garantía')).toMatchObject([
      { cents: 65_00n, doubt: 'no dice si sus precios llevan IVA' },
    ])
  })
})

describe('where a price is', () => {
  it('is told with the words of its row, without its other amounts', () => {
    const text = [
      '| Código | Equipo | Para | Coste | Margen | Precio |',
      '| --- | --- | --- | --- | --- | --- |',
      '| BN-S25 | Split de pared 2,5 kW | | 410 € | 34 % | 620 € |',
      '| BN-X | Otro | hasta 20 m² | | | 620 |',
    ].join('\n')
    expect(sourcesOf(text, 620)).toEqual([
      'BN-S25 · Split de pared 2,5 kW · Precio: 620 €',
      'BN-X · Otro · hasta 20 m² · Precio: 620',
    ])
  })

  it('is told without the other numbers of its row, which are not for everybody', () => {
    const text = [
      '| Equipo | Mg. | Coste | Dto. | Precio | Rebaja |',
      '| --- | --- | --- | --- | --- | --- |',
      '| Split | 34 % | 410 | 12 | 620 | 5 % |',
    ].join('\n')
    expect(sourcesOf(text, 620)).toEqual(['Split · Precio: 620'])
  })

  it('is told with its line, or with what is around it when the line is too long', () => {
    expect(sourcesOf('- La revisión anual cuesta 65 € por equipo.', 65)).toEqual([
      'La revisión anual cuesta 65 € por equipo',
    ])
    const [source = ''] =
      sourcesOf(`${'mucho '.repeat(200)}a 65 € ${'detrás '.repeat(200)}`, 65) ?? []
    expect(source).toContain('a 65 € detrás')
    expect(source.length).toBeLessThan(250)
  })

  it.each([
    ['numbers and amounts', `${'1 '.repeat(250_000)}\n${'1 € '.repeat(120_000)}`],
    ['the same word again and again', `${'mínimo desde '.repeat(70_000)}5 x 1 €`],
    ['the same sum again and again', `${'total, '.repeat(130_000)}5 x 1 €`],
    ['sentences about the VAT', 'Sin IVA no con IVA de el IVA + de el. '.repeat(25_000)],
    ['open brackets', `${'( '.repeat(200_000)}1 € IVA${' ('.repeat(200_000)}`],
    ['titles', '# a\n1 €\n'.repeat(100_000)],
    ['a line to separate', `${'*'.repeat(900_000)}1 €`],
    ['rows', `| IVA | Precio |\n|---|---|\n${'| a | 1 |\n'.repeat(90_000)}`],
    [
      'one row that never ends',
      `|${' precio |'.repeat(99_000)}\n|${'---|'.repeat(9)}\n|${' 1 € |'.repeat(30_000)}`,
    ],
    ['one sentence that never ends', `${'sin coste '.repeat(30_000)}IVA${', 1 €'.repeat(100_000)}`],
    ['a number that never ends', `| IVA | ${'1'.repeat(900_000)} |`],
    ['a note for each price', '1 €*\n* x\n'.repeat(60_000)],
    ['a list for each price', 'Para x (sin IVA):\n1 €\n'.repeat(20_000)],
    ['a word that never ends', `Sin IVA. Ya ${'sumaselo'.repeat(100_000)}ñ`],
  ])('is found in a text made to take forever: %s', { timeout: 30_000 }, (_what, text) => {
    // What it takes, and not how long: the computer may be busy with something else. Even so it takes twice as
    // much when all of its cores are. What this looks for would take minutes.
    const before = process.threadCpuUsage()
    expect(pricesOf(`${text}\n\nUn split: 620 €, sin IVA`)).toContain(620_00)
    const { user, system } = process.threadCpuUsage(before)
    expect((user + system) / 1000).toBeLessThan(10_000)
  })
})

describe('the amounts that somebody writes in a sentence', () => {
  it('are all there, also the ones that cannot be understood', () => {
    const text = 'Máximo 4 m; cada metro más, 28 €. Total: 1,120 € o -50 €. Pago: 40 %.'
    expect(amountsIn(text)).toMatchObject([
      { written: '28 €', cents: 28_00n },
      { written: '1,120 €', cents: null },
      { written: '50 €', cents: null },
    ])
  })

  it.each(['500.- €', '500,- €', '500.-€', '500,– €', '500,-- euros'])(
    'are read also when they are written like on a cheque: «%s»',
    (written) => {
      expect(amountsIn(`Total: ${written}`)).toMatchObject([{ written, cents: 500_00n }])
    },
  )
})

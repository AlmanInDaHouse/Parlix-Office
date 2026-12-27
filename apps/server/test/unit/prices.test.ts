import { describe, expect, it } from 'vitest'
import { amountsIn, findPrices } from '../../src/modules/knowledge/prices.ts'

/** The amounts, in cents, that a document gives as a price, out of all the ones in these tests. */
const EVERY = new Set(
  [1, 2, 3, 5, 12, 20, 28, 50, 60, 65, 112, 120, 290, 410, 500, 600, 620, 740, 750, 890, 900, 1120]
    .concat([2025, 2027, 3620, 12345])
    .flatMap((euros) => [0, 5, 20, 50].map((cents) => BigInt(euros * 100 + cents))),
)
const pricesOf = (text: string) => [...findPrices(text, EVERY).keys()].map(Number)
const sourcesOf = (text: string, euros: number) =>
  findPrices(text, new Set([BigInt(euros * 100)])).get(BigInt(euros * 100))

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
  it('rules out every price of a document that says they include it', () => {
    const text =
      '# Tarifa\n\nPrecios con IVA.\n\n| Equipo | Precio |\n| --- | --- |\n| Uno | 620 € |'
    expect(pricesOf(text)).toEqual([])
    expect(pricesOf(text.replace('con IVA', 'sin IVA'))).toEqual([620_00])
    expect(pricesOf('Un split: 620 €, IVA incluido')).toEqual([])
    expect(pricesOf('Un split: 620 € + IVA. IVA no incluido.')).toEqual([620_00])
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
    expect(pricesOf(text)).toEqual([620_00, 60_00])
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

  it('is told with its line, or with what is around it when the line is too long', () => {
    expect(sourcesOf('- La revisión anual cuesta 65 € por equipo.', 65)).toEqual([
      'La revisión anual cuesta 65 € por equipo',
    ])
    const [source = ''] =
      sourcesOf(`${'antes '.repeat(200)}a 65 € ${'después '.repeat(200)}`, 65) ?? []
    expect(source).toContain('a 65 € después')
    expect(source.length).toBeLessThan(250)
  })

  it('is found in a text made to take forever', () => {
    expect(pricesOf(`${'1 '.repeat(1_000_000)}\n${'1 € '.repeat(300_000)}\n620 €`)).toContain(
      620_00,
    )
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
})

import { DOCUMENT_PART_MAX, TOOLS } from '@office/contracts'
import { brisaNorteDocuments } from '@office/testkit'
import { describe, expect, it } from 'vitest'
import { ApiFailure } from '../../src/http/failure.ts'
import {
  type Passage,
  toPassages as split,
  splitText,
  toPart,
} from '../../src/modules/knowledge/passages.ts'

const toPassages = (text: string) => split(text, DOCUMENT_PART_MAX)
const EXCERPT_MAX = 1000
const row = (n: number, width = 40) => `| P-${n} | ${'pieza '.repeat(width / 6)}| ${n},50 € |\n`
const table = (rows: number, width?: number) =>
  `| Código | Pieza | Precio |\n| --- | --- | --- |\n${Array.from({ length: rows }, (_, n) => row(n, width)).join('')}`
const words = (count: number) => Array.from({ length: count }, (_, n) => `palabra${n}`).join(' ')

/** What `documents.read` gives for each part. */
const partsOf = (passages: Passage[]) =>
  Array.from({ length: passages.at(-1)?.part ?? 0 }, (_, index) =>
    toPart(
      passages.filter(({ part }) => part === index + 1),
      DOCUMENT_PART_MAX,
    ),
  )

const long = `# Catálogo\n\n${words(300)}\n\n## Piezas\n\n### De cobre\n\nCon dos años de garantía.\n\n${table(900)}\n## Final\n\n${words(3000)}\n`

describe('a document is split into passages', () => {
  it.each([
    ...brisaNorteDocuments.map(({ title, text }): [string, string] => [title, text]),
    ['a long one', long],
    ['one without titles nor blank lines', `${words(40)}\n`.repeat(400)],
    ['a single endless line', 'x'.repeat(30_000)],
    ['one that starts with blank lines and has no end of line', '\n\n\nHola'],
  ])(
    'and together they are the whole text, without losing or repeating anything: %s',
    (_, text) => {
      const passages = toPassages(text)
      expect(passages.map((passage) => passage.text).join('')).toBe(text)
      for (const { context, text } of passages) {
        expect((context + text).length).toBeLessThanOrEqual(EXCERPT_MAX)
      }
    },
  )

  it('by its titles, and each one says the titles it is under', () => {
    const text =
      '# Tarifa\n\nSin IVA.\n\n## Instalación\n\n### Cassette\n\n480 € por unidad.\n\n### Split\n\n290 €.\n\n## Equipos\n\nVer lista.\n'
    expect(toPassages(text)).toEqual([
      { part: 1, headings: 'Tarifa', context: '', text: '# Tarifa\n\nSin IVA.\n\n' },
      {
        part: 1,
        headings: 'Tarifa\nInstalación\nCassette',
        context: '',
        text: '## Instalación\n\n### Cassette\n\n480 € por unidad.\n\n',
      },
      {
        part: 1,
        headings: 'Tarifa\nInstalación\nSplit',
        context: '## Instalación\n',
        text: '### Split\n\n290 €.\n\n',
      },
      { part: 1, headings: 'Tarifa\nEquipos', context: '', text: '## Equipos\n\nVer lista.\n' },
    ])
  })

  it('and one in the middle of a table carries its header, so each figure has its column', () => {
    const passages = toPassages(`## Piezas\n\n${table(60)}`)
    expect(passages.length).toBeGreaterThan(3)
    for (const { context, text } of passages.slice(1)) {
      expect(context).toBe('## Piezas\n| Código | Pieza | Precio |\n| --- | --- | --- |\n')
      expect(text).toMatch(/^(\| P-\d+ .* € \|\n)+$/)
    }
  })

  it('and a # inside a piece of code is not a title', () => {
    const [passage, ...others] = toPassages(
      'Copia:\n\n```\n# cada noche\n| no | es |\n```\n\nFin.\n',
    )
    expect(passage).toMatchObject({ headings: '', context: '' })
    expect(others).toEqual([])
  })

  it('without cutting a word, nor a character that takes two places', () => {
    for (const { text } of toPassages(words(2000))) expect(text).toMatch(/^palabra\d+ .*\d ?$/)
    for (const { text } of toPassages('🔧'.repeat(3000))) expect(text.isWellFormed()).toBe(true)
  })
})

describe('a long document is read in parts', () => {
  it('that fit in what an agent can be given, with every passage in one of them', () => {
    const parts = partsOf(toPassages(long))
    expect(parts.length).toBeGreaterThan(5)
    for (const [index, part] of parts.entries()) {
      expect(TOOLS['documents.read'].output.shape.text.safeParse(part).success).toBe(true)
      expect(index === parts.length - 1 || part.length > DOCUMENT_PART_MAX - 1100).toBe(true)
    }
  })

  it.each([40, 1500, 11_000])(
    'without cutting a row of a table, even if it takes %i characters',
    (width) => {
      const rows = width > 10_000 ? 5 : 300
      const parts = partsOf(toPassages(`## Piezas\n\n${table(rows, width)}`))
      expect(parts.length).toBeGreaterThan(1)
      const found = parts.join('').match(/^\| P-\d+ \| (pieza )+\| \d+,50 € \|$/gm)
      expect(found).toHaveLength(rows)
      for (const part of parts) {
        expect(part.length).toBeLessThanOrEqual(DOCUMENT_PART_MAX)
        expect(part).toMatch(/ \|\n$/)
      }
    },
  )

  it('and a row is only cut when it does not fit even alone', () => {
    const parts = partsOf(toPassages(table(2, 30_000)))
    expect(parts.length).toBeGreaterThan(4)
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(DOCUMENT_PART_MAX)
  })

  it('and one that starts in the middle of a table has its header too', () => {
    const [, second] = partsOf(toPassages(`## Piezas\n\n${table(600)}`))
    expect(second).toMatch(/^## Piezas\n\| Código \| Pieza \| Precio \|\n\| --- .*\n\| P-\d+ /)
  })
})

describe('a text made to take forever', () => {
  it('is split like any other', () => {
    const started = performance.now()
    toPassages(`| a |\n|${'-'.repeat(900_000)}x\n`)
    expect(performance.now() - started).toBeLessThan(3000)
  })
})

it('a document with a section for each word is not taken, because each one is a row', () => {
  const sections = (count: number) => splitText('# a\nb\n'.repeat(count), DOCUMENT_PART_MAX)
  expect(sections(30_000).passages).toHaveLength(30_000)
  expect(() => sections(30_001)).toThrow(ApiFailure)
  expect(() => sections(30_001)).toThrow(/demasiados apartados.*Divídelo/)
})

describe('a text made to fill the memory', () => {
  /** All that is kept of a document, for each letter that it has. */
  const growth = (text: string) =>
    toPassages(text).reduce(
      (total, { headings, context, text }) =>
        total + headings.length + context.length + text.length,
      0,
    ) / text.length

  it('does not carry its title in every passage when it is as long as a page', () => {
    const title = `# ${words(40)}`
    const passages = toPassages(`# Catálogo\n\n${title}\n\n${words(2000)}\n`)
    expect(passages.length).toBeGreaterThan(10)
    for (const { headings, context } of passages) {
      expect([headings, context]).toEqual(['Catálogo', ''])
    }
    expect(passages.map(({ text }) => text).join('')).toContain(title)
    const [longest] = toPassages(`# ${'a'.repeat(150)}\n\nTexto.\n`)
    expect(longest?.headings).toHaveLength(150)
  })

  it.each([
    ['one endless title', `# ${'título '.repeat(3000)}\n${'texto '.repeat(3000)}`],
    [
      'long titles, one inside another',
      [1, 2, 3, 4, 5].map((level) => `${'#'.repeat(level)} ${'título '.repeat(100)}\n`).join('') +
        `###### a\n${'texto '.repeat(150)}\n`.repeat(20),
    ],
    [
      'an endless header of a table',
      `|${'columna '.repeat(3000)}|\n|---|\n${'| a |\n'.repeat(3000)}`,
    ],
  ])('takes no more than twice what it says: %s', (_name, text) => {
    expect(growth(text)).toBeLessThan(2)
  })
})

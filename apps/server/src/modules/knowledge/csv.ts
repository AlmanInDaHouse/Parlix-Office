/** A CSV as a table of Markdown. Null when a quote is never closed: nobody knows which cell is which. */
export function csvToTable(text: string): string | null {
  const rows = parse(text, separatorOf(text))
  return rows && toTable(rows)
}

/**
 * The first row is the header, unless it is said that there is none. Only the header is as wide as the
 * widest row: with all of them, a small file could take up all the memory.
 */
export function toTable([first, ...others]: string[][], header = true): string {
  if (!first) return ''
  const width = others.reduce((most, row) => Math.max(most, row.length), first.length)
  const line = (cells: string[]) => `| ${cells.join(' | ')} |\n`
  const wide = Array.from({ length: width }, (_, at) => asCell(first[at]))
  const top = header ? [wide, wide.map(() => '---')] : [wide]
  return [...top.map(line), ...others.map((row) => line(row.map(asCell)))].join('')
}

/** A row is a line: what is inside a cell can neither break it nor open another one. */
export const asCell = (text = '') => text.replace(/\s+/g, ' ').trim().replaceAll('|', '\\|')

/** The one that is most times in the first line, outside the quotes. Excel in Spanish uses `;`. */
function separatorOf(text: string): string {
  const [first = ''] = text
    .replace(/"[^"]*"/g, '')
    .trimStart()
    .split('\n', 1)
  const times = (separator: string) => first.split(separator).length
  return [';', '\t', ','].reduce((best, other) => (times(other) > times(best) ? other : best))
}

function parse(text: string, separator: string): string[][] | null {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let blank = true
  let quoted = false
  const endCell = () => {
    row.push(cell)
    cell = ''
    blank = true
  }
  const endRow = () => {
    endCell()
    if (row.some((value) => value.trim())) rows.push(row)
    row = []
  }
  for (let at = 0; at < text.length; at++) {
    const char = text[at]
    if (quoted) {
      if (char !== '"') cell += char
      else if (text[at + 1] === '"') cell += text[at++]
      else quoted = false
    } else if (char === '"' && blank) {
      quoted = true
      blank = false
      cell = ''
    } else if (char === separator) endCell()
    else if (char === '\n') endRow()
    else {
      cell += char
      blank &&= !char?.trim()
    }
  }
  endRow()
  return quoted ? null : rows
}

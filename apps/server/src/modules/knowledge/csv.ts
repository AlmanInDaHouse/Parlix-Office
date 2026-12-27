/** A CSV as a table of Markdown. Null when a quote is never closed: nobody knows which cell is which. */
export function csvToTable(text: string): string | null {
  const rows = parse(text, separatorOf(text))
  return rows && toTable(rows)
}

/** The first row is the header, unless it is said that there is none. */
export function toTable(rows: string[][], header = true): string {
  const width = Math.max(0, ...rows.map((row) => row.length))
  const line = (cells: string[]) => `| ${cells.join(' | ')} |\n`
  const lines = rows.map((row) => line(Array.from({ length: width }, (_, at) => asCell(row[at]))))
  if (header && lines.length > 0) lines.splice(1, 0, line(Array(width).fill('---')))
  return lines.join('')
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
  let quoted = false
  const endCell = () => {
    row.push(cell)
    cell = ''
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
    } else if (char === '"' && !cell.trim()) {
      quoted = true
      cell = ''
    } else if (char === separator) endCell()
    else if (char === '\n') endRow()
    else cell += char
  }
  endRow()
  return quoted ? null : rows
}

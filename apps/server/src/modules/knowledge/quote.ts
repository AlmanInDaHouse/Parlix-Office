/** How much of a line is shown on each side of what somebody has to look at. */
export const AROUND = 100

export function around(line: string, at: number, room = AROUND): string {
  const [from, to] = [Math.max(0, at - room), at + room]
  const text = line.slice(from, to).replace(/^\s*(?:(?:[-*+•#>]+|\d{1,3}[.)])\s+)+/, '')
  return `${from > 0 ? '…' : ''}${text.trim()}${to < line.length ? '…' : ''}`.replace(/[.:]$/, '')
}

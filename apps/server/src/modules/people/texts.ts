import { checkProfileText } from '@office/contracts'

/**
 * What is written about somebody, in one line and without anything that cannot be seen: agents would get
 * an order hidden between two letters, and the person reading their own record would not.
 */
export const tidied = (text: string) =>
  text
    .toWellFormed()
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .replace(/[\p{Cf}\p{DI}]/gu, '')
    .normalize('NFC')
    .trim()

/**
 * What a record is called in what stays for ever, the audit log and the plan: its name up to the first
 * word that `checkProfileText` warns about. Whoever has decided to leave it in the record has not decided
 * to leave it there too, where nobody could ever take it away.
 */
export function labelOf(name: string) {
  const starts = checkProfileText(name).map(({ excerpt }) => name.indexOf(excerpt))
  if (starts.length === 0) return name
  const clean = name.slice(0, Math.min(...starts)).replace(/[^\p{L}\p{N}.]+$/u, '')
  return clean || 'Una persona'
}

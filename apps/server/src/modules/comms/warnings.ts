import type { ReceivedMail } from '../../ports/inbox.ts'
import { line } from './words.ts'

/** As much as the agent that reads a mail gets of it. Nobody writes more to ask for something. */
export const READ_MAX = 30_000

/**
 * What a person should know before reading a mail, by what can be seen from outside. That it gives orders is not here:
 * whoever reads it says so.
 */
export function warningsOf(
  { name, text, headers }: { name: string | null; text: string } & Pick<ReceivedMail, 'headers'>,
  { people, email }: { people: readonly string[]; email: string },
): string[] {
  const warnings: string[] = []
  const taken = name && people.find((person) => isSameName(name, person))
  if (taken) {
    warnings.push(
      `Firma como «${taken}», que es de la empresa. Comprueba la dirección antes de fiarte.`,
    )
  }
  const others = (headers.get('reply-to') ?? [])
    .flatMap((value) => value.slice(0, 2000).match(/[^\s<>,;"]+@[^\s<>,;"]+/g) ?? [])
    .filter((address) => address.toLowerCase() !== email)
  if (others.length > 0) {
    const where = line(others.join(', '), 300, 'otra')
    warnings.push(`Pide que se le conteste en «${where}». La respuesta va a quien escribe.`)
  }
  if (text.length > READ_MAX) warnings.push('Es muy largo: el agente solo lee el principio.')
  return warnings
}

/** The whole name, wherever it is. With only «Laura», every client who is called so would look like a liar. */
function isSameName(name: string, person: string) {
  const own = wordsOf(person)
  const said = new Set(wordsOf(name.slice(0, 1000)))
  return own.length > 1 && own.every((word) => said.has(word))
}
const wordsOf = (name: string) =>
  name
    .normalize('NFKD')
    .replace(/[\p{M}\p{Cf}]/gu, '')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? []

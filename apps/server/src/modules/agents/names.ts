/** Its words, without accents, capitals nor anything that cannot be seen. */
const wordsOf = (name: string): string[] =>
  name
    .normalize('NFKD')
    .replace(/[\p{M}\p{Cf}]/gu, '')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? []

/**
 * Whose name an agent would be taking, or null. One that can be taken for somebody who works here is one
 * step away from signing as them (section 12). It counts when it only has words of that name, «Laura» or
 * «Benítez, Laura», and when it has the whole of it, «Asistente Laura Benítez».
 */
export function personCalled(name: string, people: readonly string[]): string | null {
  const words = wordsOf(name)
  if (words.length === 0) return null
  const has = (all: string[], some: string[]) => some.every((word) => all.includes(word))
  const isTaken = (person: string) => {
    const own = wordsOf(person)
    return has(own, words) || (own.length > 1 && has(words, own))
  }
  return people.find(isTaken) ?? null
}

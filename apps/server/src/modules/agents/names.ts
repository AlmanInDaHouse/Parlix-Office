/** Its words, without accents, capitals nor anything that cannot be seen. */
const wordsOf = (name: string): string[] =>
  name
    .normalize('NFKD')
    .replace(/[\p{M}\p{Cf}]/gu, '')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? []

/**
 * What only says that it is a machine, and what it is for when it says it: «asistente virtual», «agente
 * de luz». Only «bot» counts when it is glued to a name, «LauraBot»: no other one is written like that.
 */
const MACHINE =
  /(?:(?:^| )(?:agente|asistente|virtual|chatbot|robot|ia|ai)|bot)(?: del? .*)?(?= |$)/g

/**
 * Whose name an agent would be taking, or null. One that can be taken for somebody who works here is one
 * step away from signing as them (section 12). It counts when it only has words of that name, «Laura» or
 * «Benítez, Laura», also when it says that it is a machine, «Agente Laura». And when it has the whole of
 * it, whatever there is around. «Agente de luz» says what it is for, even if there is a Luz.
 */
export function personCalled(name: string, people: readonly string[]): string | null {
  const words = wordsOf(name)
  const called = wordsOf(words.join(' ').replace(MACHINE, ''))
  const has = (all: string[], some: string[]) => some.every((word) => all.includes(word))
  const isTaken = (person: string) => {
    const own = wordsOf(person)
    const isOnlyTheirs = [words, called].some((some) => some.length > 0 && has(own, some))
    return isOnlyTheirs || (own.length > 1 && has(words, own))
  }
  return people.find(isTaken) ?? null
}

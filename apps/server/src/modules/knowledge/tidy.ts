/**
 * The same line breaks and accents everywhere, and nothing that cannot be seen: whoever hid an order
 * between two letters would be talking to the agents behind people's backs.
 *
 * No language puts more than thirty marks on a letter, which is also what Unicode admits (UAX 15).
 * Putting a longer heap of them in order takes the square of its length, so it is cut before that, and
 * after taking away what was between them. The last two of the class are marks only for a search.
 */
export const tidy = (text: string) =>
  text
    .toWellFormed()
    .replace(/\r\n?|[\f\v\u0085\u2028\u2029]/g, '\n')
    .replace(/[^\P{Cc}\t\n]|[\p{Cf}\p{DI}]/gu, '')
    .replace(/([\p{M}\uFF9E\uFF9F]{30})[\p{M}\uFF9E\uFF9F]+/gu, '$1')
    .normalize('NFC')
    // Looked for only from where the spaces start: from each of them, a long run would take forever.
    .replace(/(?<![^\S\n])[^\S\n]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')

/** For what goes in one line, such as a title. */
export const tidyLine = (text: string) => tidy(text).replace(/\s+/g, ' ').trim()

/** Cut where it has to be, without leaving half a letter behind. */
export const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1).toWellFormed()}…` : text

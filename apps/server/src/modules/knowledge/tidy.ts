/**
 * The same line breaks and accents everywhere, and nothing that cannot be seen: whoever hid an order
 * between two letters would be talking to the agents behind people's backs.
 */
export const tidy = (text: string) =>
  text
    .toWellFormed()
    .normalize('NFC')
    .replace(/\r\n?|[\f\v\u0085\u2028\u2029]/g, '\n')
    .replace(/[^\P{Cc}\t\n]|[\p{Cf}\p{DI}]/gu, '')
    // Looked for only from where the spaces start: from each of them, a long run would take forever.
    .replace(/(?<![^\S\n])[^\S\n]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')

/** For what goes in one line, such as a title. */
export const tidyLine = (text: string) => tidy(text).replace(/\s+/g, ' ').trim()

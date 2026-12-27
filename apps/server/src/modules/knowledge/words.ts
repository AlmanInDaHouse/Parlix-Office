/**
 * What is kept and what is asked for are written in the same way before looking for their roots.
 * People write without accents, and Postgres gives some words another root without them, or in plural:
 * 18 of 134 everyday nouns. With this, 3.
 */
export const toSearchable = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    // The same number: 1.120 and 1120, 2,5 and 2.5.
    .replace(/(?<![\d.,])\d{1,3}(?:\.\d{3})+(?![\d.])/g, (number) => number.replaceAll('.', ''))
    .replace(/(\d),(?=\d)/g, '$1.')
    // The same root: «unidades» and «unidad», «años» and «año», «splits» and «split».
    .replace(/([aeiou][dlnr])es\b/g, '$1')
    .replace(/\b([a-z]{2,3}[aeo])s\b/g, '$1')
    .replace(/([bcdfgklmnprt])s\b/g, '$1')
    // This one the other way round: only in plural is it the root of «instalar».
    .replace(/([cs])ion\b/g, '$1iones')
    .replace(/[^\p{L}\p{N}.]+|(?<!\d)\.|\.(?!\d)/gu, ' ')
    .trim()

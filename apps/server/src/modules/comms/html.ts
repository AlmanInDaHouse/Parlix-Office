/** What is inside these is for the browser, and nobody reads it. */
const UNSEEN = new Set([
  'script',
  'style',
  'head',
  'title',
  'template',
  'noscript',
  'svg',
  'iframe',
])
/** After these there is another line. */
const BLOCKS =
  /^(?:address|article|aside|blockquote|br|dd|div|dl|dt|figure|footer|form|h[1-6]|header|hr|main|ol|p|pre|section|table|tr|ul)$/
const CELLS = /^(?:td|th)$/

/**
 * What a page says, and nothing else of it: neither where its links go nor its images, which would tell whoever
 * sent them that somebody is looking. It is not for showing it anywhere as a page.
 *
 * It goes through it once and never back: whoever writes one on purpose does not keep anybody waiting.
 */
export function htmlToText(html: string): string {
  const said: string[] = []
  /** What nobody sees, and until where. */
  let unseen: string | null = null
  let at = 0
  const say = (text: string) => {
    if (unseen === null && text !== '') said.push(text)
  }
  while (at < html.length) {
    const open = html.indexOf('<', at)
    if (open < 0) {
      say(inOneLine(html.slice(at)))
      break
    }
    say(inOneLine(html.slice(at, open)))
    if (html.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 4)
      if (end < 0) break
      at = end + 3
      continue
    }
    // `a < b` is text, and not the beginning of anything.
    const tag = /^<\/?([a-z][a-z0-9]{0,20})(?=[\s/>])|^<[!?]/i.exec(html.slice(open, open + 24))
    if (!tag) {
      say('<')
      at = open + 1
      continue
    }
    const end = endOfTag(html, open)
    if (end < 0) break
    at = end + 1
    const name = tag[1]?.toLowerCase() ?? ''
    const isClosing = html[open + 1] === '/'
    if (unseen !== null) {
      // The head is allowed not to say where it ends.
      if ((isClosing && name === unseen) || (unseen === 'head' && name === 'body')) unseen = null
    } else if (UNSEEN.has(name) && !isClosing && html[end - 1] !== '/') unseen = name
    // The next one, or the end of the list, already begins another line.
    else if (name === 'li') say(isClosing ? '' : '\n- ')
    else if (BLOCKS.test(name)) say(name === 'p' || /^h\d$/.test(name) ? '\n\n' : '\n')
    else if (CELLS.test(name)) say(' ')
  }
  return said
    .join('')
    .split('\n')
    .map((line) => line.replace(/ {2,}/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Where a tag ends: what is between quotes does not count. */
function endOfTag(html: string, from: number): number {
  let quote: string | null = null
  for (let at = from + 1; at < html.length; at++) {
    const char = html[at]
    if (quote !== null) {
      if (char === quote) quote = null
    } else if (char === '>') return at
    // Only behind an `=`: a loose one, as in «d'accord», would take the rest of the page with it.
    else if (
      (char === '"' || char === "'") &&
      /[=]\s*$/.test(html.slice(Math.max(from, at - 8), at))
    )
      quote = char
  }
  return -1
}

const inOneLine = (text: string) => decoded(text).replace(/[\s\u00a0]+/g, ' ')

const NAMED: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  euro: '€',
  laquo: '«',
  raquo: '»',
  iquest: '¿',
  iexcl: '¡',
  ordm: 'º',
  ordf: 'ª',
  deg: '°',
  sup2: '²',
  middot: '·',
  bull: '·',
  hellip: '…',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  copy: '©',
  reg: '®',
  ccedil: 'ç',
  Ccedil: 'Ç',
}
/** `&eacute;` is an e with an acute accent, and the same with the rest. */
const ACCENTS: Readonly<Record<string, string>> = {
  acute: '\u0301',
  grave: '\u0300',
  uml: '\u0308',
  circ: '\u0302',
  tilde: '\u0303',
}

const decoded = (text: string) =>
  text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8}\d?);/gi, (whole, name: string) => {
    if (name.startsWith('#')) {
      const code = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1))
      // Half a letter, or none at all.
      const isLetter = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
      return isLetter ? String.fromCodePoint(code) : ''
    }
    const known = NAMED[name] ?? NAMED[name.toLowerCase()]
    if (known !== undefined) return known
    const [, letter, accent] = /^([a-z])(acute|grave|uml|circ|tilde)$/i.exec(name) ?? []
    return letter && accent ? `${letter}${ACCENTS[accent.toLowerCase()]}`.normalize('NFC') : whole
  })

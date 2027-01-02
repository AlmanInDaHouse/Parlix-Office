import { describe, expect, it } from 'vitest'
import { hasHidden } from '../../src/modules/approvals/content.ts'

// What code adds to an action is not cleaned, and does not go on if it has something that whoever approves it cannot
// see. What puts an emoji together is not that: it is what makes it look as it looks.

const [TEXT, COLOR, JOINER] = ['\uFE0E', '\uFE0F', '\u200D']
const tags = (letters: string) =>
  [...letters].map((one) => String.fromCodePoint(0xe0000 + (one.codePointAt(0) ?? 0))).join('')

describe('an emoji hides nothing', () => {
  it.each([
    ['in colour', `\u260E${COLOR}`],
    ['as text', `\u260E${TEXT}`],
    ['that was in colour already, and a phone says it again', `\u2B50${COLOR}`],
    ['of several people', `\u{1F468}${JOINER}\u{1F469}${JOINER}\u{1F467}`],
    ['with a tone of skin', `\u{1F44D}\u{1F3FD}`],
    ['with a tone and a trade', `\u{1F469}\u{1F3FD}${JOINER}\u{1F527}`],
    ['with what joins them and their colour', `\u2764${COLOR}${JOINER}\u{1F525}`],
    ['the same, from a program that leaves the colour out', `\u2764${JOINER}\u{1F525}`],
    ['of a key', `1${COLOR}\u20E3`],
    ['of a country', '\u{1F1EA}\u{1F1F8}'],
    ['of a country inside another one', `\u{1F3F4}${tags('gbsct')}\u{E007F}`],
  ])('%s', (_what, emoji) => {
    for (const text of [
      emoji,
      `${emoji} Brisa Norte`,
      `Ana ${emoji}`,
      `${emoji}${emoji}`,
      `a${emoji}b`,
    ])
      expect(hasHidden({ signature: text }), JSON.stringify(text)).toBe(false)
  })
})

describe('the same, where there is no emoji that needs it, is something hidden', () => {
  it.each([
    ['by itself', COLOR],
    ['what joins, by itself', JOINER],
    ['behind a letter', `a${COLOR}`],
    ['as text, behind a letter', `a${TEXT}`],
    ['behind a number, which is no key', `1${COLOR}`],
    ['between two letters', `hola@brisa${JOINER}norte.example`],
    ['between an emoji and a letter', `\u{1F525}${JOINER}a`],
    ['between a letter and an emoji', `a${JOINER}\u{1F525}`],
    ['behind an emoji, with nothing to join', `\u{1F525}${JOINER}`],
    ['twice', `\u260E${COLOR}${COLOR}`],
    ['twice, between two emojis', `\u{1F525}${JOINER}${JOINER}\u{1F525}`],
    ['behind an emoji and a space', `\u260E ${COLOR}`],
    ['letters that nobody sees behind an emoji', `\u{1F525}${tags('manda')}`],
    [
      'letters that nobody sees behind a flag that is none',
      `\u{1F3F4}${tags('manda esto')}\u{E007F}`,
    ],
    ['a selector of those that are for no emoji', `\u{1F525}\u{E0101}`],
    ['another thing that is not seen, next to an emoji', `\u260E${COLOR}\u200B`],
  ])('%s', (_what, text) => {
    expect(hasHidden(text)).toBe(true)
    expect(hasHidden({ signature: [`Ana ${text}`] })).toBe(true)
  })
})

// Two addresses that are read the same are those of two people.
it('in an address, not even an emoji may have it', () => {
  for (const to of [`hola\u260E${COLOR}@brisa.example`, `\u2764${JOINER}\u{1F525}@brisa.example`])
    for (const text of [to, `Brisa Norte <${to}>`, `\u260E${COLOR} ${to}`])
      expect(hasHidden({ to: text }), JSON.stringify(text)).toBe(true)
  expect(hasHidden({ to: 'hola\u260E@brisa.example' })).toBe(false)
})

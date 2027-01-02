import { createHash } from 'node:crypto'
import {
  type Action,
  canonicalActionContent,
  type DataUsed,
  type JsonValue,
} from '@office/contracts'
import { tidy } from '../knowledge/index.ts'

type Content = Pick<Action, 'tool' | 'args' | 'resolved' | 'effect'>

/** What a person approves, in 64 letters. With a comma of difference it is another one. */
export const hashOf = (content: Content): string =>
  createHash('sha256').update(canonicalActionContent(content)).digest('hex')

/** What a model has written, without anything that whoever approves it could not see. */
export function visible(value: JsonValue): JsonValue {
  if (typeof value === 'string') return tidy(value)
  if (Array.isArray(value)) return value.map((one) => visible(one))
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, visible(one)]))
}

/**
 * Whether what code adds has something that cannot be seen. It is not taken away as with the rest: without it, an
 * address may be that of somebody else. That is why in an address not even an emoji may have it.
 */
export function hasHidden(value: JsonValue): boolean {
  if (typeof value === 'string') {
    const rest = value.replace(/\S+/g, (word) =>
      word.includes('@') ? word : word.replace(EMOJI, ''),
    )
    return !value.isWellFormed() || HIDDEN.test(rest)
  }
  if (value === null || typeof value !== 'object') return false
  return Object.values(value).some(hasHidden)
}
// The ones that Unicode says that nobody sees, and the two line breaks that are not one everywhere.
const HIDDEN = /[^\P{Cc}\t\n]|[\p{Cf}\p{DI}\p{Zl}\p{Zp}]/u
// Some are made of several, and of what says how each one looks: «☎️» is a telephone and its colour. There, and nowhere
// else, what nobody sees by itself is seen.
const EMOJI =
  /\p{RGI_Emoji_Tag_Sequence}|\p{Emoji_Keycap_Sequence}|\p{ExtPict}[\p{EMod}\uFE0E\uFE0F]?(?:\u200D\p{ExtPict}[\p{EMod}\uFE0E\uFE0F]?)*/gv

/** As many as the format of an action takes. */
const DATA_MAX = 100

/** What weighs the most in the rule of two goes first, in case not all of them fit. */
export const mostImportant = (dataUsed: readonly DataUsed[]): DataUsed[] => {
  const weight = ({ trusted, sensitivity }: DataUsed) =>
    (trusted ? 0 : 2) + (sensitivity === 'public' ? 0 : 1)
  return dataUsed.toSorted((one, other) => weight(other) - weight(one)).slice(0, DATA_MAX)
}

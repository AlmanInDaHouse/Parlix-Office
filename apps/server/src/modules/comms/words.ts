import { createHash } from 'node:crypto'
import { cut, tidyLine } from '../knowledge/index.ts'

/** What goes in one line of what everybody sees. The original stays whole in its message. */
export const line = (text: string, max: number, otherwise: string) =>
  cut(tidyLine(text), max) || otherwise

/** Postgres takes neither the character zero nor half a letter. All the rest stays as they wrote it. */
export const storable = (text: string) => text.replaceAll('\0', '').toWellFormed()

const ID_MAX = 250

/**
 * The id of a mail as it is kept and looked for: without its `<>`. When it is too long, or has something that no id
 * can have, what stands for it: it goes back in the header of our answer. Null when it says none.
 */
export function messageIdFrom(text: string): string | null {
  const id = storable(text).trim().replace(/^<|>$/g, '').trim()
  if (!id) return null
  const isFit = id.length <= ID_MAX && /^[!-;=?-~]+$/.test(id)
  return isFit ? id : createHash('sha256').update(id).digest('hex')
}

/** As many as anybody would look at. The last ones are the nearest. */
const ANSWERED_MAX = 50

/** The mails that this one says that it answers, the nearest first. */
export function answeredBy(headers: ReadonlyMap<string, readonly string[]>): string[] {
  const idsIn = (name: string) =>
    (headers.get(name) ?? []).flatMap((value) => value.match(/<[^<>\s]+>/g) ?? [])
  const all = [...idsIn('in-reply-to'), ...idsIn('references').toReversed()]
  return [...new Set(all.slice(0, ANSWERED_MAX).flatMap((id) => messageIdFrom(id) ?? []))]
}

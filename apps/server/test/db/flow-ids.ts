import { createHash } from 'node:crypto'

/**
 * A flow is about a row of ours, so its id is a uuid. The tests call each one by a name that says what happens
 * to it, and this is what turns one into the other. In SQL it is `md5('the name')::uuid`.
 */
const names = new Map<string, string>()

export function idOf(name: string): string {
  const hex = createHash('md5').update(name).digest('hex')
  const id = hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
  names.set(id, name)
  return id
}

/** The name of an id that comes from one, or the id as it is. */
export const nameOf = (id: string) => names.get(id) ?? id

/** What another process has written with ids, for which it knows no names. */
export const withNames = (text: string) =>
  text.replace(/[0-9a-f]{8}(?:-[0-9a-f]{4,12}){4}/g, nameOf)

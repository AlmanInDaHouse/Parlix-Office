import { ApiFailure, type Issue, MOST_ISSUES } from './failure.ts'

export const MB = 1024 * 1024
/** How much of a request is read, and how much whoever sends more than that hears that fits. */
export interface BodyLimit {
  bytes: number
  said: number
}
export const upTo = (bytes: number): BodyLimit => ({ bytes, said: bytes })
/** A file travels as text, which takes up a third more, and with other fields. Nobody has to know that. */
export const withFile = (bytes: number): BodyLimit => ({
  bytes: Math.ceil(bytes / 3) * 4 + MB,
  said: bytes,
})
/** Plenty for a form. Whatever needs more says so when its route is added. */
export const BODY_LIMIT = upTo(MB)
/** Far beyond what any format needs, and far from where a function that calls itself runs out of room. */
const DEEPEST = 100

/** More than anybody sends by mistake. Whoever goes on after this does not get to hear why it is not wanted. */
const MOST_DISCARDED = 64 * MB

/**
 * Reads what nobody has read of a request, and keeps none of it. A browser that is still sending does not
 * listen: if it is answered before, it finds the connection closed and never knows what was wrong.
 */
export async function discardRest({ body }: Request): Promise<void> {
  // Null when there is nothing, locked when it has been read to the end.
  if (!body || body.locked) return
  const reader = body.getReader()
  let size = 0
  while (size <= MOST_DISCARDED) {
    // It breaks when whoever sends it leaves half way. Then there is nobody to answer.
    const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }))
    if (done) return
    size += value?.length ?? 0
  }
}

/** What a request brings, up to a limit. When there is too much it leaves the rest to `discardRest`. */
export async function readJson(request: Request, limit: BodyLimit): Promise<unknown> {
  // What a form of another site can send without asking never says it is JSON.
  if (!/^application\/json\s*(;|$)/i.test(request.headers.get('content-type') ?? '')) {
    throw unreadable()
  }
  if (Number(request.headers.get('content-length')) > limit.bytes) throw tooMuch(limit)
  const bytes = await readBytes(request, limit.bytes)
  if (!bytes) throw tooMuch(limit)
  const value = parse(bytes)
  const issues = unkeepable(value)
  if (issues.length > 0)
    throw new ApiFailure('invalid', 'Hay texto que no se puede guardar.', issues)
  return value
}

const unreadable = () => new ApiFailure('invalid', 'La petición no se entiende.')
const tooMuch = ({ said }: BodyLimit) =>
  new ApiFailure('invalid', `Es demasiado grande: aquí caben ${said / MB} MB como mucho.`)

/** Null when there are more than that. */
async function readBytes({ body }: Request, maxBytes: number): Promise<Buffer | null> {
  const chunks: Uint8Array[] = []
  let size = 0
  const reader = body?.getReader()
  while (reader) {
    // It breaks when whoever sends it leaves half way.
    const { done, value } = await reader.read().catch(() => {
      throw unreadable()
    })
    if (done) break
    size += value.length
    if (size > maxBytes) {
      reader.releaseLock()
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

function parse(bytes: Buffer): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    throw unreadable()
  }
}

/**
 * Postgres keeps neither the character zero nor half a character, and only says so when it gets it.
 * Here it is known where they are, in whatever format. A name is pointed at from the place it is in,
 * because it cannot be written.
 */
function unkeepable(value: unknown): Issue[] {
  const issues: Issue[] = []
  const path: Issue['path'] = []
  const look = (value: unknown) => {
    if (path.length > DEEPEST) throw unreadable()
    if (typeof value === 'string') return check(value)
    if (typeof value !== 'object' || value === null) return
    for (const [key, inner] of Array.isArray(value) ? value.entries() : Object.entries(value)) {
      if (typeof key === 'string' && !check(key)) continue
      path.push(key)
      look(inner)
      path.pop()
    }
  }
  const check = (text: string) => {
    const keeps = !text.includes('\0') && text.isWellFormed()
    if (!keeps && issues.length < MOST_ISSUES) {
      issues.push({ path: [...path], message: 'Lleva un carácter que no se puede guardar.' })
    }
    return keeps
  }
  look(value)
  return issues
}

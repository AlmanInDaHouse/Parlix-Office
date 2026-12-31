import type { PieceId } from '@office/contracts'
import type { Studio } from './studio.ts'

/** Open for a little while after the last picture, in case more are asked for. */
const LINGER_MS = 4000

/**
 * Takes the pictures one by one, letting the page breathe between them, and keeps them: a list with
 * all the pieces can be opened and closed as many times as wanted.
 */
export class Pictures {
  readonly #open: () => Promise<Studio>
  readonly #taken = new Map<PieceId, Promise<string>>()
  #studio: Promise<Studio> | null = null
  #last: Promise<unknown> = Promise.resolve()
  #waiting = 0
  #closing: ReturnType<typeof setTimeout> | undefined

  constructor(open: () => Promise<Studio>) {
    this.#open = open
  }

  /** The address of the picture of a piece, for an image. */
  of(piece: PieceId): Promise<string> {
    const known = this.#taken.get(piece)
    if (known) return known
    this.#waiting++
    const picture = this.#last.then(() => this.#take(piece))
    this.#taken.set(piece, picture)
    this.#last = picture
      // One that fails does not stop the next ones, and it can be asked for again.
      .catch(() => this.#taken.delete(piece))
      .finally(() => {
        if (--this.#waiting === 0) this.#closing = setTimeout(() => this.#close(), LINGER_MS)
      })
    return picture
  }

  async #take(piece: PieceId) {
    clearTimeout(this.#closing)
    this.#studio ??= this.#open()
    const studio = await this.#studio.catch((error) => {
      this.#studio = null
      throw error
    })
    const blob = await studio.shoot(piece)
    await new Promise((resolve) => setTimeout(resolve))
    return URL.createObjectURL(blob)
  }

  #close() {
    const studio = this.#studio
    this.#studio = null
    studio?.then(({ close }) => close())
  }
}

interface Point {
  x: number
  y: number
}

interface Handlers {
  onDrag: (dx: number, dy: number) => void
  onPinch: (at: Point, factor: number) => void
  onTap: (at: Point) => void
}

/** How far a press can slip before it is a drag, in pixels. Fingers are less precise than mice. */
const SLACK: Record<string, number> = { mouse: 5, pen: 7, touch: 10 }

/**
 * Turns what each finger does into what the person wants: move the model, bring it closer or press
 * something. It does not know the browser, so it can be tested without one.
 */
export class Gestures {
  readonly #on: Handlers
  readonly #fingers = new Map<number, Point>()
  #start: (Point & { slack: number }) | null = null

  constructor(on: Handlers) {
    this.#on = on
  }

  get isDragging() {
    return this.#fingers.size > 0 && this.#start === null
  }

  down(id: number, kind: string, { x, y }: Point) {
    this.#fingers.set(id, { x, y })
    // A second finger means that it was not a press.
    this.#start = this.#fingers.size === 1 ? { x, y, slack: SLACK[kind] ?? 5 } : null
  }

  /**
   * `isHeld` says whether it is still pressed. A button that goes up out of the window, or behind a
   * dialog of the system, tells nobody: this is how one finds out when it comes back.
   */
  move(id: number, to: Point, isHeld = true) {
    if (!isHeld) this.cancel(id)
    const from = this.#fingers.get(id)
    if (!from) return
    if (this.#start) {
      if (Math.hypot(to.x - this.#start.x, to.y - this.#start.y) <= this.#start.slack) return
      this.#start = null
    }
    const [other] = [...this.#fingers].filter(([finger]) => finger !== id).map(([, at]) => at)
    this.#fingers.set(id, { x: to.x, y: to.y })
    const [dx, dy] = [to.x - from.x, to.y - from.y]
    if (!other) {
      this.#on.onDrag(dx, dy)
      return
    }
    const apart = (a: Point) => Math.max(1, Math.hypot(a.x - other.x, a.y - other.y))
    this.#on.onDrag(dx / 2, dy / 2)
    this.#on.onPinch({ x: (to.x + other.x) / 2, y: (to.y + other.y) / 2 }, apart(to) / apart(from))
  }

  up(id: number) {
    if (!this.#fingers.delete(id)) return
    const start = this.#start
    this.#start = null
    if (start) this.#on.onTap({ x: start.x, y: start.y })
  }

  cancel(id: number) {
    if (this.#fingers.delete(id)) this.#start = null
  }
}

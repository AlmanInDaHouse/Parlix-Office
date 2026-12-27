/**
 * Who has the keyboard, and who gets it when whoever has it goes away. With nobody having it, a screen
 * reader goes quiet and the next Tab starts again from the top of the page. It is solved here, once: a
 * button that leaves because of what it does, a row that is deleted or a panel that closes have nothing
 * to remember.
 */

/** Goes on whatever opens next to the page or on top of it, and closes: it knows where it came from. */
export const OPENED = { 'data-opened': '' }
const origins = new WeakMap<Element, readonly HTMLElement[]>()
/** Whoever has it, or had it last, and what is around them that can have it too, from the inside out. */
let had: readonly HTMLElement[] = []
/** The last thing the person did was with the keyboard, and not with the mouse or a finger. */
let isByKeyboard = false
/** The forms that nobody has touched since they were sent, and what had the keyboard then. */
const sent = new WeakMap<HTMLFormElement, Element | null>()

/** Once, for the whole app. */
export function keepKeyboard() {
  const on = <Name extends keyof DocumentEventMap>(
    name: Name,
    hear: (event: DocumentEventMap[Name]) => void,
  ) => document.addEventListener(name, hear, { capture: true, passive: true })

  on('focusin', ({ target }) => {
    const opened = target instanceof Element && target.closest('[data-opened]')
    // Only the first time: looking out of a panel for a moment does not change where it was opened from.
    if (opened && !origins.get(opened)?.length && !opened.contains(had[0] ?? null)) {
      origins.set(opened, had)
    }
    had = placesFrom(target)
  })
  on('keydown', () => {
    isByKeyboard = true
  })
  // A screen reader presses without any key, and then there is no finger or mouse to count either.
  on('click', ({ detail }) => {
    if (detail === 0) isByKeyboard = true
  })
  for (const name of ['pointerdown', 'wheel'] as const) {
    on(name, () => {
      isByKeyboard = false
    })
  }
  on('submit', ({ target }) => {
    if (target instanceof HTMLFormElement) sent.set(target, document.activeElement)
  })
  on('input', ({ target }) => {
    const { form } = target as HTMLInputElement
    if (form) sent.delete(form)
  })
  new MutationObserver(() => {
    if (isAdrift()) give([...had, ...document.querySelectorAll<HTMLElement>('main')])
  }).observe(document, {
    subtree: true,
    childList: true,
    attributeFilter: ['disabled', 'hidden'],
  })
}

/**
 * Escape closes an open panel from anywhere around it, except from a field: there it is for the field,
 * or for the dialog that both are in.
 */
export const isEscapeFor = (panel: Element, target: Element) =>
  panel.contains(target) || !target.matches('input, select, textarea')

/** Something on the page and what is around it. After a panel or a dialog, where it was opened from. */
function placesFrom(start: EventTarget | null) {
  const places: HTMLElement[] = []
  let node = start instanceof Element && start !== document.body ? start : null
  for (; node; node = node.parentElement) {
    if (node instanceof HTMLElement && (node === start || node.hasAttribute('tabindex'))) {
      places.push(node)
    }
    places.push(...(origins.get(node) ?? []))
  }
  return places
}

const canHave = (node: Element) =>
  node.isConnected &&
  !node.matches(':disabled') &&
  node.checkVisibility({ visibilityProperty: true })

/** Whoever had it cannot have it any more: they are gone, or switched off, or something hides them. */
export function isAdrift() {
  const now = document.activeElement
  const who = now === document.body ? had[0] : now
  return Boolean(who && !canHave(who))
}

/** To the first of these that can have it. The page only moves for whoever is using the keyboard. */
function give(places: readonly HTMLElement[]) {
  for (const place of places) {
    if (!canHave(place)) continue
    place.focus({ preventScroll: !isByKeyboard })
    if (document.activeElement === place) return
  }
}

export const isKeyboardInUse = () => isByKeyboard

/**
 * For a field that turns out to be wrong. If it is because its form has been sent, the first one gets
 * the keyboard, unless the person has gone on to something else meanwhile. Says whether it has.
 */
export function goToMistake(field: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement) {
  const { form } = field
  const now = document.activeElement
  if (!form || !sent.has(form)) return false
  const isStillThere = now === document.body || now === sent.get(form)
  sent.delete(form)
  if (!isStillThere || now === field) return false
  field.focus()
  return true
}

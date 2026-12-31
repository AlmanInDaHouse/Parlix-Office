import { keepKeyboard } from '../src/ui/keyboard.ts'

// jsdom draws nothing, so nothing in it has a size to watch, and only what says so is hidden.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}
if (typeof document !== 'undefined') {
  Element.prototype.scrollIntoView ??= () => {}
  Element.prototype.checkVisibility ??= function (this: Element) {
    return this.closest('[hidden]') === null
  }
  // Like in main.tsx.
  keepKeyboard()
}

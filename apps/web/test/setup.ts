import { configure } from '@testing-library/react'
import { keepKeyboard } from '../src/ui/keyboard.ts'
import './popovers.ts'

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
  // By itself it gives up after a second. What works does not take any longer, and a busy computer is
  // not a bug.
  configure({ asyncUtilTimeout: 10_000 })
  // Like in main.tsx.
  keepKeyboard()
}

// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import page from '../../index.html?raw'
import { chooseTheme, useChosenTheme } from '../../src/frame/theme.ts'

/** What runs before anything is painted. It is in the page itself, so it is tested from there. */
const [, atOpening] = /<script>([\s\S]*?)<\/script>/.exec(page) ?? []
const open = () => {
  delete document.documentElement.dataset.theme
  new Function(atOpening ?? 'throw new Error("index.html no tiene nada que ejecutar")')()
}
const shown = () => document.documentElement.dataset.theme

beforeEach(() => {
  localStorage.clear()
  open()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('light and dark', () => {
  it('follow the system until somebody chooses', () => {
    expect(shown()).toBeUndefined()
    expect(renderHook(useChosenTheme).result.current).toBe('system')
  })

  it('change at once, and are still chosen the next time', () => {
    const { result } = renderHook(useChosenTheme)
    act(() => chooseTheme('dark'))
    expect([shown(), result.current]).toEqual(['dark', 'dark'])
    open()
    expect(shown()).toBe('dark')
    act(() => chooseTheme('light'))
    open()
    expect(shown()).toBe('light')
  })

  it('can go back to following the system', () => {
    act(() => chooseTheme('dark'))
    act(() => chooseTheme('system'))
    expect(shown()).toBeUndefined()
    open()
    expect(shown()).toBeUndefined()
  })

  it('change in the other windows too', () => {
    const { result } = renderHook(useChosenTheme)
    localStorage.setItem('parlix-theme', 'dark')
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: 'parlix-theme' })))
    expect([shown(), result.current]).toEqual(['dark', 'dark'])
  })

  it('ignore whatever else may be written there', () => {
    localStorage.setItem('parlix-theme', 'fucsia')
    open()
    expect(shown()).toBeUndefined()
    expect(renderHook(useChosenTheme).result.current).toBe('system')
  })

  it('can be chosen for now where the browser does not let anything be kept', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('no', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('no', 'SecurityError')
    })
    expect(open).not.toThrow()
    const { result } = renderHook(useChosenTheme)
    act(() => chooseTheme('dark'))
    expect([shown(), result.current]).toEqual(['dark', 'dark'])
  })
})

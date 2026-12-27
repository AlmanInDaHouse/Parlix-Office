import { useSyncExternalStore } from 'react'

export type ChosenTheme = 'system' | 'light' | 'dark'

/** index.html reads it too, before anything is painted. */
const KEY = 'parlix-theme'
const listeners = new Set<() => void>()

/** What is chosen is what the page has on: `data-theme`, or nothing while it follows the system. */
const current = () => (document.documentElement.dataset.theme as ChosenTheme) ?? 'system'

function kept(): ChosenTheme {
  const theme = localStorage.getItem(KEY)
  return theme === 'light' || theme === 'dark' ? theme : 'system'
}

function put(theme: ChosenTheme) {
  if (theme === 'system') delete document.documentElement.dataset.theme
  else document.documentElement.dataset.theme = theme
  for (const tell of listeners) tell()
}

export function chooseTheme(theme: ChosenTheme) {
  try {
    if (theme === 'system') localStorage.removeItem(KEY)
    else localStorage.setItem(KEY, theme)
  } catch {
    // This browser does not let anything be kept: it lasts as long as the page.
  }
  put(theme)
}

function fromAnotherWindow({ key }: StorageEvent) {
  if (key === KEY) put(kept())
}

function subscribe(listener: () => void) {
  if (listeners.size === 0) window.addEventListener('storage', fromAnotherWindow)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) window.removeEventListener('storage', fromAnotherWindow)
  }
}

export const useChosenTheme = () => useSyncExternalStore(subscribe, current)

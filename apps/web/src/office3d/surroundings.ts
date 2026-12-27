import { hourOf } from '@office/scene'
import { useEffect, useState, useSyncExternalStore } from 'react'

const MINUTE = 60_000

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const media = window.matchMedia(query)
      media.addEventListener('change', onChange)
      return () => media.removeEventListener('change', onChange)
    },
    () => window.matchMedia(query).matches,
  )
}

export const useReducedMotion = () => useMedia('(prefers-reduced-motion: reduce)')

/** What the person has chosen in the app or, if nothing, what their system says. */
export function useTheme(): 'light' | 'dark' {
  const isDarkSystem = useMedia('(prefers-color-scheme: dark)')
  const chosen = useSyncExternalStore(
    (onChange) => {
      const observer = new MutationObserver(onChange)
      observer.observe(document.documentElement, { attributeFilter: ['data-theme'] })
      return () => observer.disconnect()
    },
    () => document.documentElement.dataset.theme,
  )
  if (chosen === 'light' || chosen === 'dark') return chosen
  return isDarkSystem ? 'dark' : 'light'
}

/** The hour of whoever is looking: the office is lit like the street behind their window. */
export function useHour(): number {
  const [hour, setHour] = useState(() => hourOf(new Date()))
  useEffect(() => {
    const timer = setInterval(() => setHour(hourOf(new Date())), MINUTE)
    return () => clearInterval(timer)
  }, [])
  return hour
}

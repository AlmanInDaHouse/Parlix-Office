import { AgentState } from '@office/contracts'
import { describe, expect, it } from 'vitest'
import { STATUS, statusOf } from '../src/status.ts'

const luminance = (hex: string) => {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => {
    const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [dark = 0, light = 0] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (light + 0.05) / (dark + 0.05)
}

describe('how a state looks', () => {
  it('covers every state, each with its own words, icon and colours', () => {
    const looks = Object.values(STATUS)
    expect(Object.keys(STATUS).sort()).toEqual([...AgentState.options, 'halted'].sort())
    for (const field of ['label', 'icon', 'light', 'dark'] as const) {
      expect(new Set(looks.map((look) => look[field])).size, field).toBe(looks.length)
    }
  })

  it('is readable as text on the light and dark backgrounds of the panels', () => {
    for (const [key, look] of Object.entries(STATUS)) {
      for (const board of ['#eceeec', '#ffffff']) {
        expect(contrast(look.light, board), `${key} en claro`).toBeGreaterThanOrEqual(4.5)
      }
      for (const night of ['#0f1815', '#17221e']) {
        expect(contrast(look.dark, night), `${key} en oscuro`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })

  it('tells slow from stuck, and a person’s stop from everything else', () => {
    const working = { state: 'working', slow: true, halted: false } as const
    expect(statusOf(working)).toMatchObject({
      key: 'working',
      label: 'Trabajando, va lento',
      slow: true,
    })
    expect(statusOf({ ...working, halted: true })).toMatchObject({ key: 'halted', slow: false })
  })

  it('never says that who waits for a person is slow: it would be that person', () => {
    const waiting = { state: 'waiting_person', slow: true, halted: false } as const
    expect(statusOf(waiting)).toMatchObject({ label: 'Esperando a una persona', slow: false })
  })
})

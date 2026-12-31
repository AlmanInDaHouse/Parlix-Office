import type { AgentState } from '@office/contracts'
import type { AgentLive } from '@office/contracts/api'

/**
 * How each state looks (R4), for the bubbles of the scene and for the lists alike: a colour, an icon
 * and words, never the colour alone. Imported as `@office/scene/status`, without Three.js.
 */
export type StatusKey = AgentState | 'halted'

export interface StatusLook {
  label: string
  /** Readable as text on the panels of docs/direccion-visual.md: at least 4.5:1, light and dark. */
  light: string
  dark: string
  /** SVG path in a 24×24 box, filled with the even-odd rule. */
  icon: string
}

export const STATUS: Record<StatusKey, StatusLook> = {
  idle: {
    label: 'Libre',
    light: '#5f6a65',
    dark: '#a4b1ab',
    icon: 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm0 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8Z',
  },
  working: {
    label: 'Trabajando',
    light: '#1a6b50',
    dark: '#62cda3',
    icon: 'M5.5 9.7a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6Zm6.5 0a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6Zm6.5 0a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6Z',
  },
  waiting_approval: {
    label: 'Esperando aprobación',
    light: '#855200',
    dark: '#f2b750',
    icon: 'M12 4a5 5 0 0 0-5 5h3a2 2 0 1 1 3.2 1.6c-1.5 1.1-2.7 2-2.7 4.4h3c0-1 .5-1.4 1.5-2.1A5 5 0 0 0 12 4Zm-1.5 12.5h3v3h-3z',
  },
  waiting_person: {
    label: 'Esperando a una persona',
    light: '#524cae',
    dark: '#b0abf9',
    icon: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM4.5 20c0-3.9 3.4-6.5 7.5-6.5s7.5 2.6 7.5 6.5z',
  },
  stuck: {
    label: 'Atascado',
    light: '#ad3022',
    dark: '#ff9181',
    icon: 'M12 3 22 20.5H2L12 3Zm-1.3 6.5.3 5.5h2l.3-5.5h-2.6Zm1.3 6.7a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6Z',
  },
  budget_stopped: {
    label: 'Parado por presupuesto',
    light: '#84356f',
    dark: '#e79bd4',
    icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm-1 3h2v1.6c1.6.3 2.6 1.3 2.7 2.8h-2.1c-.1-.7-.7-1.1-1.6-1.1s-1.5.4-1.5 1c0 .5.4.8 1.4 1l1.1.2c2 .4 3 1.3 3 2.9 0 1.6-1.1 2.7-3 3V18h-2v-1.6c-1.8-.3-2.9-1.3-3-2.9h2.2c.1.7.8 1.2 1.8 1.2s1.7-.4 1.7-1.1c0-.5-.4-.8-1.4-1l-1.1-.2c-2-.4-2.9-1.3-2.9-2.8 0-1.5 1-2.6 2.7-2.9z',
  },
  done: {
    label: 'Terminado',
    light: '#1b6199',
    dark: '#82c0f3',
    icon: 'm9.5 18.6-6-6 2.3-2.3 3.7 3.7 8.7-8.7 2.3 2.3z',
  },
  halted: {
    label: 'Parado por una persona',
    light: '#17211d',
    dark: '#e7eeea',
    icon: 'M8 3h8l5 5v8l-5 5H8l-5-5V8zm1 6v6h6V9z',
  },
}

/**
 * Being stopped by a person wins over anything else. Slow is not stuck: it keeps its state. Whoever
 * waits for a person is never slow: it would say how long that person takes (section 12).
 */
export function statusOf(agent: Pick<AgentLive, 'state' | 'slow' | 'halted'>) {
  const key: StatusKey = agent.halted ? 'halted' : agent.state
  const look = STATUS[key]
  const slow = agent.slow && key !== 'halted' && key !== 'waiting_person'
  return { ...look, key, slow, label: slow ? `${look.label}, va lento` : look.label }
}

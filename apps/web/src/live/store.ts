import { applyOfficeEvent, type OfficeEvent } from '@office/contracts'
import type { OfficeSnapshot } from '@office/contracts/api'
import { create } from 'zustand'

const RECENT = 60

export interface LiveState {
  /** `closed`: not signed in, or not any more. Nothing is kept of what could be seen before. */
  connection: 'connecting' | 'live' | 'reconnecting' | 'closed'
  snapshot: OfficeSnapshot | null
  /** Newest first. */
  recent: OfficeEvent[]
}

export const useLive = create<LiveState>(() => ({
  connection: 'connecting',
  snapshot: null,
  recent: [],
}))

/**
 * Applies the next event. Says `gap` when one is missing in between, or when it is about an agent
 * that is newer than the snapshot: the caller has to take another one, because applying it anyway
 * would leave the office in a state that never existed.
 */
export function receive(state: LiveState, event: OfficeEvent): LiveState | 'gap' {
  if (!state.snapshot) return 'gap'
  if (event.seq <= state.snapshot.seq) return state
  if (event.seq !== state.snapshot.seq + 1) return 'gap'
  if (
    event.type === 'agent.state' &&
    !state.snapshot.agents.some(({ agentId }) => agentId === event.target.id)
  ) {
    return 'gap'
  }
  return {
    ...state,
    snapshot: {
      ...state.snapshot,
      seq: event.seq,
      at: event.at,
      agents: [...applyOfficeEvent(state.snapshot.agents, event)],
    },
    recent: [event, ...state.recent].slice(0, RECENT),
  }
}

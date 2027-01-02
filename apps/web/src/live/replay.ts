import { applyOfficeEvent, type OfficeEvent, type OfficeEventType } from '@office/contracts'
import type { AgentLive, ReplayStart } from '@office/contracts/api'
import { call } from '../api/client.ts'

const PAGE = 500

/** What deserves a mark on the slider: where something came in, went out or needed a person. */
const MARKED: ReadonlySet<OfficeEventType> = new Set([
  'task.created',
  'handoff.requested',
  'handoff.resolved',
  'approval.requested',
  'approval.resolved',
  'mail.received',
  'mail.sent',
  'mail.changed',
  'budget.stopped',
])

export interface ReplayMoment {
  agents: readonly AgentLive[]
  /** The last thing that had happened by then. Null before the first event. */
  last: OfficeEvent | null
}

/** A stretch of the past to go back and forth over (R8). Nothing here touches the live office. */
export interface Replay {
  from: number
  to: number
  planVersion: number | null
  marks: OfficeEvent[]
  /** How the office was at a moment, in milliseconds since 1970. */
  at(time: number): ReplayMoment
}

export type ReplayRange = { taskId: string } | { from: string; to: string }

export async function loadReplay(range: ReplayRange, signal?: AbortSignal): Promise<Replay> {
  const start = await call('getReplayStart', { query: range })
  const events: OfficeEvent[] = []
  let after = start.afterSeq
  while (after < start.lastSeq) {
    signal?.throwIfAborted()
    const page = await call('listEvents', { query: { after, limit: PAGE } })
    const wanted = page.events.filter(({ seq }) => seq <= start.lastSeq)
    const last = wanted.at(-1)
    if (!last) break
    events.push(...wanted)
    after = last.seq
  }
  return createReplay(start, events)
}

export function createReplay(start: ReplayStart, events: readonly OfficeEvent[]): Replay {
  // One state per event. They share every agent that did not change, so a whole day is cheap.
  const times: number[] = []
  const states: (readonly AgentLive[])[] = []
  let agents: readonly AgentLive[] = start.agents
  let clock = Date.parse(start.from)
  for (const event of events) {
    agents = applyOfficeEvent(agents, event)
    // The clock of the server can be set back; the order of the events cannot.
    clock = Math.max(clock, Date.parse(event.at))
    times.push(clock)
    states.push(agents)
  }
  return {
    from: Date.parse(start.from),
    to: Date.parse(start.to),
    planVersion: start.planVersion,
    marks: events.filter(({ type }) => MARKED.has(type)),
    at(time) {
      const index = countUpTo(times, time) - 1
      return { agents: states[index] ?? start.agents, last: events[index] ?? null }
    },
  }
}

/** How many of the sorted times are not later than this one. */
function countUpTo(times: readonly number[], time: number) {
  let low = 0
  let high = times.length
  while (low < high) {
    const middle = (low + high) >> 1
    if ((times[middle] ?? 0) <= time) low = middle + 1
    else high = middle
  }
  return low
}

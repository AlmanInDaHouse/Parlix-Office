import type { QueryClient } from '@tanstack/react-query'
import { markAllChanged, markChanged } from '../api/queries.ts'
import { EVENT_TOPICS, type Topic } from '../api/topics.ts'
import type { Freshness } from './connect.ts'

/** The events of one step arrive together; asking once for all of them is enough. */
const TOGETHER_MS = 200

/** Tells the queries what each event leaves out of date. */
export function keepFresh(queries: QueryClient): Freshness {
  const changed = new Set<Topic>()
  const flush = () => {
    const topics = [...changed]
    changed.clear()
    void markChanged(queries, topics)
  }
  return {
    event({ type }) {
      // The first one starts the wait, and the rest join it.
      if (changed.size === 0) setTimeout(flush, TOGETHER_MS)
      for (const topic of EVENT_TOPICS[type]) changed.add(topic)
    },
    everything: () => void markAllChanged(queries),
  }
}

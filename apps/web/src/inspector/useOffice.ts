import { useQuery } from '@tanstack/react-query'
import { read } from '../api/queries.ts'
import { useLive } from '../live/store.ts'

/** The office in its two halves: who is in it, live, and its plan. The scene draws the same two. */
export function useOffice() {
  const snapshot = useLive((state) => state.snapshot)
  const { data, error, refetch } = useQuery(read('getPlan'))
  return {
    snapshot,
    /** Undefined until it comes, and null in a company that has not drawn any. */
    plan: data && (data.current?.plan ?? null),
    version: data?.current?.info.version ?? null,
    /** Only when there is nothing to show: an old plan is better than none. */
    failure: error && !data ? { error, onRetry: () => void refetch() } : null,
  }
}

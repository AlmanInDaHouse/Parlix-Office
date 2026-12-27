import type { OfficeSnapshot } from '@office/contracts/api'
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { read } from '../api/queries.ts'
import { useLive } from '../live/store.ts'
import { byName } from './places.ts'

/**
 * By name, and before the other agents the one that hands out their work. It is the only order that
 * there is for people: any other one would be saying something about them (section 12).
 */
const inOrder = ({ departments, agents, people, ...rest }: OfficeSnapshot): OfficeSnapshot => ({
  ...rest,
  departments: [...departments].sort(byName),
  agents: [...agents].sort(
    (a, b) => Number(b.orchestrator) - Number(a.orchestrator) || byName(a, b),
  ),
  people: [...people].sort(byName),
})

/** The office in its two halves: who is in it, live, and its plan. The scene draws the same two. */
export function useOffice() {
  const live = useLive((state) => state.snapshot)
  const { data, error, refetch } = useQuery(read('getPlan'))
  return {
    snapshot: useMemo(() => live && inOrder(live), [live]),
    /** Undefined until it comes, and null in a company that has not drawn any. */
    plan: data && (data.current?.plan ?? null),
    version: data?.current?.info.version ?? null,
    /** Only when there is nothing to show: an old plan is better than none. */
    failure: error && !data ? { error, onRetry: () => void refetch() } : null,
  }
}

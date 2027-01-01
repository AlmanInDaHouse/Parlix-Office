import type { TaskCard } from '@office/contracts/api'
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query'
import { useRef } from 'react'
import type { TasksSearch } from '../address.ts'
import { call } from '../api/client.ts'

const VIEWS = { cerradas: 'closed', todas: 'all' } as const
export const viewOf = ({ cuales }: TasksSearch) => (cuales ? VIEWS[cuales] : ('open' as const))

/** The tasks of a list, as many as have been asked for. */
export function useTasks(search: TasksSearch) {
  const query = {
    view: viewOf(search),
    status: search.estado,
    departmentId: search.departamento,
    agentId: search.agente,
    limit: 30,
  }
  const { data, error, refetch, isPlaceholderData, ...more } = useInfiniteQuery({
    // By its name first, like all the others: with that it is asked again when a task changes.
    queryKey: ['listTasks', query],
    queryFn: ({ pageParam }) => call('listTasks', { query: { ...query, cursor: pageParam } }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: ({ nextCursor }) => nextCursor ?? undefined,
    // Until the others come, the ones from before: an empty page would only blink.
    placeholderData: keepPreviousData,
  })
  const filter = JSON.stringify(query)
  const tasks = data?.pages.flatMap((page) => page.tasks)
  return {
    tasks: useSteadyOrder(tasks, filter, isPlaceholderData),
    /** What these are the answer to. It is the last filter when the one of now has not come yet. */
    isOld: isPlaceholderData,
    filter,
    failure: error && !data ? { error, onRetry: () => void refetch() } : null,
    hasMore: more.hasNextPage,
    isBringing: more.isFetchingNextPage,
    bringMore: () => void more.fetchNextPage(),
  }
}

/**
 * The server puts first what has changed last, and while there is work going on that is every second: whoever goes
 * to press one would press another. So each one stays where it was, and only the new ones go on top. On coming
 * back to the page, or on filtering, they are again as the server says.
 */
function useSteadyOrder(tasks: TaskCard[] | undefined, filter: string, isOld: boolean) {
  const last = useRef<{ filter: string; ids: readonly string[] }>({ filter, ids: [] })
  if (!tasks) return undefined
  const byId = new Map(tasks.map((task) => [task.id, task]))
  const before = last.current.filter === filter || isOld ? last.current.ids : []
  const known = new Set(before)
  const ids = [...byId.keys()]
  const firstKnown = ids.findIndex((id) => known.has(id))
  const isNew = (id: string) => !known.has(id)
  const order = [
    ...ids.slice(0, Math.max(firstKnown, 0)).filter(isNew),
    ...before.filter((id) => byId.has(id)),
    // Further down than all the others there can only be the ones that have just been brought.
    ...ids.slice(Math.max(firstKnown, 0)).filter(isNew),
  ]
  // The same order again gives the same one, so it does not matter how many times this is done.
  last.current = { filter: isOld ? last.current.filter : filter, ids: order }
  return order.flatMap((id) => byId.get(id) ?? [])
}

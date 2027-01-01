import type { TaskCard } from '@office/contracts/api'
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useRef } from 'react'
import type { TasksSearch } from '../address.ts'
import { call } from '../api/client.ts'
import { read } from '../api/queries.ts'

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
  const { data, error, refetch, isPlaceholderData, isStale, ...more } = useInfiniteQuery({
    // By its name first, like all the others: with that it is asked again when a task changes.
    queryKey: ['listTasks', query],
    queryFn: ({ pageParam }) => call('listTasks', { query: { ...query, cursor: pageParam } }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: ({ nextCursor }) => nextCursor ?? undefined,
    // Until the others come, the ones from before: an empty page would only blink.
    placeholderData: keepPreviousData,
  })
  const filter = JSON.stringify(query)
  return {
    tasks: useSteady(
      data?.pages.map((page) => page.tasks),
      filter,
      isPlaceholderData,
      // What was left from the last time, until it is known what has happened since.
      (isStale && !more.isFetchedAfterMount) || error !== null,
    ),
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
 * to press one would press another. So each one stays where it was, and only the new ones go on top. Also the one
 * that is not what was asked for any more, because it has ended, for one: it stays with how it is now. On coming
 * back to the page, or on filtering, they are again as the server says: what is there until it says it, which may
 * have ended meanwhile, has no place to keep.
 */
function useSteady(
  pages: TaskCard[][] | undefined,
  filter: string,
  isOld: boolean,
  isLeftOver: boolean,
) {
  const last = useRef<{ filter: string; cards: readonly TaskCard[] }>({ filter, cards: [] })
  const before = last.current.filter === filter || isOld ? last.current.cards : []
  // While one page comes after another a task may change and be in both.
  const asked = new Map(pages?.flat().map((task) => [task.id, task]))
  const hasLeft = pages !== undefined && before.some(({ id }) => !asked.has(id))
  // Of all at once, and not one by one: there may be many, and they are asked for again with every change. It has
  // the ones that changed last, so the one that has just gone is among them. One that is not there cannot be read
  // any more, or a hundred others have changed since.
  const all = useQuery({
    ...read('listTasks', { query: { view: 'all', limit: 100 } }),
    enabled: hasLeft,
  })
  if (!pages) return undefined
  const others = new Map(all.data?.tasks.map((task) => [task.id, task]))
  const isKnown = all.data !== undefined && !all.isFetching && !all.error
  const stays = before.flatMap(
    (task) => asked.get(task.id) ?? others.get(task.id) ?? (isKnown ? [] : task),
  )

  const known = new Set(before.map(({ id }) => id))
  const isNew = ({ id }: TaskCard) => !known.has(id)
  // What comes by itself is among the ones that changed last. Under all of those there is only what has been brought.
  const [first = []] = pages
  const lastKnown = first.findLastIndex((task) => !isNew(task))
  const onTop = (lastKnown < 0 ? first : first.slice(0, lastKnown)).filter(isNew)
  for (const { id } of onTop) known.add(id)
  const cards = [...onTop, ...stays, ...[...asked.values()].filter(isNew)]
  // The same ones again give the same ones, so it does not matter how many times this is done.
  if (!isLeftOver) last.current = { filter: isOld ? last.current.filter : filter, cards }
  return cards
}

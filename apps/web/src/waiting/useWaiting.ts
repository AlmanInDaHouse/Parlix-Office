import type { WaitingItem } from '@office/contracts/api'
import { useQuery } from '@tanstack/react-query'
import { useLocation, useParams, useSearch } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import { readApproval, readTask, type Thing } from '../address.ts'
import { read } from '../api/queries.ts'
import { announce } from '../ui/index.ts'
import { newsOf } from './words.ts'

/**
 * «Te esperan N cosas»: what whoever is looking can unblock. The server has already left out all the rest, and
 * nothing here thinks it over: it is about this person, and of no other one is it told anywhere (section 12).
 */
export function useWaiting() {
  const { data, error, refetch } = useQuery(read('listWaiting'))
  return {
    items: data?.items,
    /** Only when nothing is known: what there was a moment ago is better than nothing. */
    failure: error && !data ? { error, onRetry: () => void refetch() } : null,
  }
}

/** The desk from which something about a task is asked of whoever is looking, if there is one. */
export const deskOf = (items: readonly WaitingItem[] | undefined, taskId: string): Thing | null =>
  items?.find((item) => item.taskId === taskId && item.desk)?.desk ?? null

/** What waits at the desk of an agent for whoever is looking. */
export const atDesk = (items: readonly WaitingItem[] | undefined, agentId: string) =>
  (items ?? []).filter(({ desk }) => desk?.type === 'agent' && desk.id === agentId)

/** What is open now, which already says by itself what happens to it. */
function useOpen() {
  const { ver } = useSearch({ strict: false })
  const { taskId, approvalId } = useParams({ strict: false })
  return [taskId, approvalId, readTask(ver), readApproval(ver)].filter(Boolean)
}

/** What arrives within this long is said together. */
const TOGETHER_MS = 1000

/**
 * Tells whoever cannot see the number that something else waits for them: once, in the frame. What there was when
 * the page opened is no news.
 */
export function useWaitingNews(items: readonly WaitingItem[] | undefined) {
  const known = useRef<ReadonlySet<string> | null>(null)
  const news = useRef(new Map<string, WaitingItem>())
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const open = useOpen()
  useEffect(() => {
    if (!items) return
    const now = new Map(items.map((item) => [`${item.kind} ${item.id}`, item]))
    for (const [key, item] of known.current ? now : []) {
      if (known.current?.has(key) || open.includes(item.id) || open.includes(item.taskId ?? '')) {
        continue
      }
      news.current.set(key, item)
    }
    // It does not wait any more: somebody else got there first.
    for (const key of news.current.keys()) if (!now.has(key)) news.current.delete(key)
    known.current = new Set(now.keys())
    if (news.current.size === 0) return
    timer.current ??= setTimeout(() => {
      timer.current = undefined
      const text = newsOf([...news.current.values()])
      news.current.clear()
      if (text) announce(text)
    }, TOGETHER_MS)
  }, [items, open])
  useEffect(() => () => clearTimeout(timer.current), [])
}

/** The same office, drawn in three ways. */
const DRAWINGS = ['/', '/lista', '/organigrama'] as const
/** The one that they were looking at last: whoever does not use the 3D is not taken to it. */
export function useDrawing() {
  const pathname = useLocation({ select: (now) => now.pathname })
  const last = useRef<(typeof DRAWINGS)[number]>('/')
  last.current = DRAWINGS.find((drawing) => drawing === pathname) ?? last.current
  return last.current
}

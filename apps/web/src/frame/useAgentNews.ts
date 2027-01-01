import type { AgentLive } from '@office/contracts/api'
import { type StatusKey, statusOf } from '@office/scene/status'
import { useEffect, useEffectEvent } from 'react'
import { useLive } from '../live/store.ts'
import { announce } from '../ui/index.ts'

/** What changes within this long is said together. */
const TOGETHER_MS = 2000
/**
 * Only what asks for somebody and what is finished. Who is free or at work changes all the time, and
 * telling it would leave whoever uses a screen reader without hearing anything else.
 */
const NEWS: Partial<Record<StatusKey, [one: string, many: string]>> = {
  waiting_approval: ['espera aprobación', 'esperan aprobación'],
  waiting_person: ['espera a una persona', 'esperan a una persona'],
  stuck: ['se ha atascado', 'se han atascado'],
  budget_stopped: ['se ha parado por presupuesto', 'se han parado por presupuesto'],
  halted: ['está parado por una persona', 'están parados por una persona'],
  done: ['ha terminado', 'han terminado'],
}
/** The ones that ask for somebody, who may be whoever is listening. */
const ASKS: readonly StatusKey[] = ['waiting_approval', 'waiting_person', 'stuck', 'budget_stopped']
const NUMBERS = ['', '', 'Dos', 'Tres', 'Cuatro', 'Cinco', 'Seis', 'Siete', 'Ocho', 'Nueve']

/** All that has happened, in as few sentences as it takes: «Tres agentes esperan aprobación.» */
function tell(news: Iterable<{ key: StatusKey; name: string }>) {
  const names = new Map<StatusKey, string[]>()
  for (const { key, name } of news) names.set(key, [...(names.get(key) ?? []), name])
  const sentences = [...names].map(([key, who]) => {
    const [one, many] = NEWS[key] ?? []
    return who.length === 1
      ? `${who[0]} ${one}.`
      : `${NUMBERS[who.length] ?? who.length} agentes ${many}.`
  })
  announce(sentences.join(' '))
}

/**
 * Tells what happens in the office to whoever cannot see it. Once, in the frame. How everybody was
 * when the page opened is no news: that is what the page is for.
 *
 * `isTold` says of an agent that what it asks for has been said already, and with what it is: see `useWaitingNews`.
 */
export function useAgentNews(isTold: (agentId: string) => boolean = () => false) {
  const isToldNow = useEffectEvent(isTold)
  useEffect(() => {
    let known: ReadonlyMap<string, StatusKey> | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    const news = new Map<string, { key: StatusKey; name: string }>()

    const look = (agents: readonly AgentLive[] | undefined) => {
      if (!agents) return
      const now = new Map(agents.map((agent) => [agent.agentId, statusOf(agent).key]))
      for (const { agentId, name } of known ? agents : []) {
        const key = now.get(agentId)
        if (!key || key === known?.get(agentId)) continue
        if (NEWS[key]) news.set(agentId, { key, name })
        // It does not ask for anybody any more. But what it has finished is still finished.
        else if (news.get(agentId)?.key !== 'done') news.delete(agentId)
      }
      known = now
      if (news.size === 0) return
      timer ??= setTimeout(() => {
        timer = undefined
        for (const [agentId, { key }] of news) {
          if (ASKS.includes(key) && isToldNow(agentId)) news.delete(agentId)
        }
        if (news.size > 0) tell(news.values())
        news.clear()
      }, TOGETHER_MS)
    }

    look(useLive.getState().snapshot?.agents)
    const stop = useLive.subscribe((state) => look(state.snapshot?.agents))
    return () => {
      stop()
      clearTimeout(timer)
    }
  }, [])
}

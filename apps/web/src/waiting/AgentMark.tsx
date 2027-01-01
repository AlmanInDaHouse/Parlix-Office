import type { AgentLive } from '@office/contracts/api'
import { AgentStatus } from '../ui/index.ts'
import { atDesk, useWaiting } from './useWaiting.ts'

/** How an agent is, in red if it is whoever is looking who can have it go on. */
export function AgentMark({ agent, className }: { agent: AgentLive; className?: string }) {
  const { items } = useWaiting()
  return (
    <AgentStatus
      agent={agent}
      isMine={atDesk(items, agent.agentId).length > 0}
      {...{ className }}
    />
  )
}

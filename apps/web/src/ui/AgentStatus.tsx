import type { AgentLive } from '@office/contracts/api'
import { type StatusKey, statusOf } from '@office/scene/status'
import { StatusMark } from './StatusMark.tsx'

export interface AgentStatusProps {
  agent: Pick<AgentLive, 'state' | 'slow' | 'halted'>
  /** What it waits for can be answered by whoever is looking. `AgentMark` of `src/waiting` knows it. */
  isMine?: boolean
  className?: string | undefined
}

/** Somebody has to answer them. */
const WAITS: readonly StatusKey[] = ['waiting_approval', 'waiting_person']

/**
 * How an agent is, with the same drawing, words and colour as its bubble in the office. The red pencil is only for
 * what waits for whoever is looking: what somebody else has to answer is told, and it is not in red.
 */
export function AgentStatus({ agent, isMine = false, className }: AgentStatusProps) {
  const { key, icon, label, light, dark } = statusOf(agent)
  return (
    <StatusMark
      {...{ icon, label, light, dark, className }}
      waits={isMine && WAITS.includes(key)}
    />
  )
}

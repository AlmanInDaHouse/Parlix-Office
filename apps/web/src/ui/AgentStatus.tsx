import type { AgentLive } from '@office/contracts/api'
import { type StatusKey, statusOf } from '@office/scene/status'
import { StatusMark } from './StatusMark.tsx'

export interface AgentStatusProps {
  agent: Pick<AgentLive, 'state' | 'slow' | 'halted'>
  className?: string
}

/** Somebody has to answer them. In the office they are the ones whose bubble has the red pencil. */
const WAITS: readonly StatusKey[] = ['waiting_approval', 'waiting_person']

/** How an agent is, with the same drawing, words and colour as its bubble in the office. */
export function AgentStatus({ agent, className }: AgentStatusProps) {
  const { key, icon, label, light, dark } = statusOf(agent)
  return <StatusMark {...{ icon, label, light, dark, className }} waits={WAITS.includes(key)} />
}

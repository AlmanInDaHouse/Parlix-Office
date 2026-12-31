import type { AgentLive } from '@office/contracts/api'
import { type StatusKey, statusOf } from '@office/scene/status'
import { cx } from './cx.ts'

export interface AgentStatusProps {
  agent: Pick<AgentLive, 'state' | 'slow' | 'halted'>
  className?: string
}

/** Somebody has to answer them. In the office they are the ones whose bubble has the red pencil. */
const WAITS: readonly StatusKey[] = ['waiting_approval', 'waiting_person']

/** How an agent is, with the same drawing, words and colour as its bubble in the office. */
export function AgentStatus({ agent, className }: AgentStatusProps) {
  const { key, icon, label, light, dark } = statusOf(agent)
  return (
    <span
      data-waits={WAITS.includes(key) || undefined}
      className={cx(
        'lettering-label inline-flex items-start gap-1.5 align-top',
        // A stroke in the margin, as on a plan: what it says stays in line with all the others.
        'data-waits:before:-ml-[9px] data-waits:before:self-stretch data-waits:before:border-pencil data-waits:before:border-l-3',
        className,
      )}
      style={{ color: `light-dark(${light}, ${dark})` }}
    >
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        // In the middle of the first line, whatever the size of the letters.
        className="mt-[calc((1lh-1.125rem)/2)] size-4.5 shrink-0 fill-current"
      >
        <path d={icon} fillRule="evenodd" />
      </svg>
      {label}
    </span>
  )
}

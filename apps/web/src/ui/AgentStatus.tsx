import type { AgentLive } from '@office/contracts/api'
import { statusOf } from '@office/scene/status'
import { cx } from './cx.ts'

export interface AgentStatusProps {
  agent: Pick<AgentLive, 'state' | 'slow' | 'halted'>
  className?: string
}

/** How an agent is, with the same drawing, words and colour as its bubble in the office. */
export function AgentStatus({ agent, className }: AgentStatusProps) {
  const { icon, label, light, dark } = statusOf(agent)
  return (
    <span
      className={cx('lettering-label inline-flex items-start gap-1.5', className)}
      style={{ color: `light-dark(${light}, ${dark})` }}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" className="mt-0.5 size-4.5 shrink-0 fill-current">
        <path d={icon} fillRule="evenodd" />
      </svg>
      {label}
    </span>
  )
}

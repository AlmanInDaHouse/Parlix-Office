import {
  type Autonomy,
  effectiveAutonomy,
  ORCHESTRATOR_TOOLS,
  TOOLS,
  type ToolName,
} from '@office/contracts'
import type { Agent, OrganizationPolicy, PolicyLevel } from '@office/contracts/api'

/** What a company that has not touched its limits gets: section 8 of the brief and ADR 009. */
export const DEFAULT_POLICY: OrganizationPolicy = {
  autonomy: 'supervised',
  ceiling: 'autonomous',
  perTaskUsd: 0.25,
  perDayUsd: 2,
  forbiddenTools: [],
}

/** Everything that applies to an agent, from the widest to its own. Null: whatever comes from above. */
export interface Levels {
  organization: OrganizationPolicy
  department: PolicyLevel | null
  agent: {
    autonomy: Autonomy | null
    perTaskUsd: number | null
    perDayUsd: number | null
    tools: readonly ToolName[]
  }
}

/** The orchestrator hands out work: its tools are always the same, and nobody chooses them. */
export const toolsOf = (
  { orchestrator }: { orchestrator: boolean },
  granted: readonly ToolName[],
): readonly ToolName[] => (orchestrator ? ORCHESTRATOR_TOOLS : granted)

export const lowest = (first: number, ...others: (number | null | undefined)[]) =>
  others.reduce<number>((low, limit) => Math.min(low, limit ?? low), first)

/** Limits go down and only cut: whatever is written further down never gives more than what is above. */
export function effectiveLimits({ organization, department, agent }: Levels): Agent['effective'] {
  const above = department ? [organization, department] : [organization]
  const forbidden = new Set(above.flatMap(({ forbiddenTools }) => forbiddenTools))
  return {
    autonomy: effectiveAutonomy([...above, { autonomy: agent.autonomy, ceiling: null }]),
    perTaskUsd: lowest(organization.perTaskUsd, department?.perTaskUsd, agent.perTaskUsd),
    perDayUsd: lowest(organization.perDayUsd, department?.perDayUsd, agent.perDayUsd),
    // One that is no longer in the list does not allow anything.
    tools: agent.tools.filter((tool) => Object.hasOwn(TOOLS, tool) && !forbidden.has(tool)),
  }
}

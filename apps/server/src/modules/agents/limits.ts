import { Autonomy, effectiveAutonomy, ORCHESTRATOR_TOOLS, TOOLS, ToolName } from '@office/contracts'
import type { Agent, OrganizationPolicy, PolicyLevel } from '@office/contracts/api'
import type { Issue } from '../../http/failure.ts'
import { dollars } from './money.ts'

/** What a company that has not touched its limits gets: section 8 of the brief and ADR 009. */
export const DEFAULT_POLICY: OrganizationPolicy = {
  autonomy: 'supervised',
  ceiling: 'autonomous',
  perTaskUsd: 0.25,
  perDayUsd: 2,
  forbiddenTools: [],
}

/** A department that says nothing of its own: everything comes from above. */
export const NOTHING_OF_ITS_OWN: PolicyLevel = {
  autonomy: null,
  ceiling: null,
  perTaskUsd: null,
  perDayUsd: null,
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

/** Once each and always in the same order. One that is no longer in the list does not allow anything. */
export const inOrder = (tools: readonly string[]): ToolName[] =>
  ToolName.options.filter((tool) => tools.includes(tool))

/** The orchestrator hands out work: its tools are always the same, and nobody chooses them. */
export const toolsOf = (
  { orchestrator }: { orchestrator: boolean },
  granted: readonly ToolName[],
): readonly ToolName[] => (orchestrator ? ORCHESTRATOR_TOOLS : inOrder(granted))

export const lowest = (first: number, ...others: (number | null | undefined)[]) =>
  others.reduce<number>((low, limit) => Math.min(low, limit ?? low), first)

/** What nobody below may use, whatever they have been given. */
export const forbiddenIn = ({ organization, department }: Levels): Set<ToolName> =>
  new Set([...organization.forbiddenTools, ...(department?.forbiddenTools ?? [])])

/** Limits go down and only cut: whatever is written further down never gives more than what is above. */
export function effectiveLimits(levels: Levels): Agent['effective'] {
  const { organization, department, agent } = levels
  const above = department ? [organization, department] : [organization]
  const forbidden = forbiddenIn(levels)
  return {
    autonomy: effectiveAutonomy([...above, { autonomy: agent.autonomy, ceiling: null }]),
    perTaskUsd: lowest(organization.perTaskUsd, department?.perTaskUsd, agent.perTaskUsd),
    perDayUsd: lowest(organization.perDayUsd, department?.perDayUsd, agent.perDayUsd),
    tools: agent.tools.filter((tool) => !forbidden.has(tool)),
  }
}

/** What somebody asks for: the limits of an agent or those of a department. */
export type Asked = Partial<Omit<PolicyLevel, 'forbiddenTools'>> & { tools?: readonly ToolName[] }

/** Whoever has a say over what is asked for, and what they give. */
interface Above {
  who: string
  gives: PolicyLevel
}
export const above = (
  organization: OrganizationPolicy,
  department?: PolicyLevel | null,
): Above[] => [
  { who: 'La empresa', gives: organization },
  ...(department ? [{ who: 'Su departamento', gives: department }] : []),
]

const NAMES: Record<Autonomy, string> = {
  blocked: 'bloqueado',
  supervised: 'supervisado',
  semiautonomous: 'semiautónomo',
  autonomous: 'autónomo',
}
const rank = (level: Autonomy) => Autonomy.options.indexOf(level)

/**
 * What is more than there is above, saying in each case how much there is and who gives it. What was
 * already like that is left alone: when a limit is cut above, whoever is below does not have to be put
 * right before anything else about them can be changed, because `effectiveLimits` cuts it anyway.
 */
export function beyond(asked: Asked, before: Asked | null, levels: readonly Above[]): Issue[] {
  const issues: Issue[] = []
  for (const key of ['autonomy', 'ceiling'] as const) {
    const wanted = asked[key]
    if (!wanted || wanted === before?.[key]) continue
    const tops = levels.flatMap(({ who, gives: { ceiling } }) => (ceiling ? { who, ceiling } : []))
    const [least] = tops.toSorted((one, other) => rank(one.ceiling) - rank(other.ceiling))
    if (!least || rank(wanted) <= rank(least.ceiling)) continue
    issues.push({ path: [key], message: `${least.who} no pasa de «${NAMES[least.ceiling]}».` })
  }
  for (const [key, each] of [
    ['perTaskUsd', 'por tarea'],
    ['perDayUsd', 'al día'],
  ] as const) {
    const wanted = asked[key]
    if (typeof wanted !== 'number' || wanted === before?.[key]) continue
    const tops = levels.flatMap(({ who, gives: { [key]: usd } }) =>
      usd === null ? [] : { who, usd },
    )
    const [least] = tops.toSorted((one, other) => one.usd - other.usd)
    if (!least || wanted <= least.usd) continue
    issues.push({
      path: [key],
      message: `${least.who} da como mucho ${dollars(least.usd)} ${each}.`,
    })
  }
  for (const [index, tool] of (asked.tools ?? []).entries()) {
    const forbids = levels.find(({ gives }) => gives.forbiddenTools.includes(tool))
    if (!forbids || before?.tools?.includes(tool)) continue
    const message = `${forbids.who} no permite «${TOOLS[tool].label}».`
    issues.push({ path: ['tools', index], message })
  }
  return issues
}

/** Its own ceiling is written in the same form, so there is no excuse for going over it. */
export const beyondItself = ({ autonomy, ceiling }: PolicyLevel): Issue[] =>
  autonomy && ceiling && rank(autonomy) > rank(ceiling)
    ? [
        {
          path: ['autonomy'],
          message: `No puede pasar de «${NAMES[ceiling]}», que es el techo que se pone aquí mismo.`,
        },
      ]
    : []

import { Autonomy } from '@office/contracts'
import type { OrganizationPolicy, PolicyLevel } from '@office/contracts/api'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_POLICY,
  effectiveLimits,
  type Levels,
  NOTHING_OF_ITS_OWN,
} from '../../src/modules/agents/limits.ts'
import { roundUp } from '../../src/modules/agents/money.ts'

interface Said {
  organization?: Partial<OrganizationPolicy>
  department?: Partial<PolicyLevel>
  agent?: Partial<Levels['agent']>
}
const limits = ({ organization, department, agent }: Said = {}) =>
  effectiveLimits({
    organization: { ...DEFAULT_POLICY, ...organization },
    department: department ? { ...NOTHING_OF_ITS_OWN, ...department } : null,
    agent: {
      autonomy: null,
      perTaskUsd: null,
      perDayUsd: null,
      tools: ['documents.search', 'mail.reply'],
      ...agent,
    },
  })

describe('what really applies to an agent', () => {
  it('is what the brief says while nobody touches anything', () => {
    expect(limits()).toEqual({
      autonomy: 'supervised',
      perTaskUsd: 0.25,
      perDayUsd: 2,
      tools: ['documents.search', 'mail.reply'],
    })
  })

  it('is the most specific autonomy, without going over any ceiling on the way', () => {
    expect(limits({ department: { autonomy: 'blocked' } }).autonomy).toBe('blocked')
    const semi = { autonomy: 'semiautonomous' } as const
    expect(limits({ department: { autonomy: 'blocked' }, agent: semi }).autonomy).toBe(
      'semiautonomous',
    )
    expect(limits({ organization: { ceiling: 'supervised' }, agent: semi }).autonomy).toBe(
      'supervised',
    )
  })

  it('never gives more than any of those above, whatever is written below', () => {
    const rank = (level: Autonomy) => Autonomy.options.indexOf(level)
    const orNothing = [...Autonomy.options, null]
    let tried = 0
    for (const ceiling of Autonomy.options) {
      for (const departmentCeiling of orNothing) {
        for (const departmentAutonomy of orNothing) {
          for (const own of orNothing) {
            const { autonomy } = limits({
              organization: { ceiling, autonomy: 'autonomous' },
              department: { ceiling: departmentCeiling, autonomy: departmentAutonomy },
              agent: { autonomy: own },
            })
            const top = Math.min(rank(ceiling), rank(departmentCeiling ?? 'autonomous'))
            expect(rank(autonomy)).toBeLessThanOrEqual(top)
            tried++
          }
        }
      }
    }
    expect(tried).toBe(500)
  })

  it.each([
    ['the company', 0.1, 0.2, 0.3],
    ['its department', 0.2, 0.1, 0.3],
    ['its own', 0.3, 0.2, 0.1],
  ])('is the lowest of the limits of money: %s', (_, organization, department, own) => {
    const { perTaskUsd, perDayUsd } = limits({
      organization: { perTaskUsd: organization, perDayUsd: organization },
      department: { perTaskUsd: department, perDayUsd: department },
      agent: { perTaskUsd: own, perDayUsd: own },
    })
    expect([perTaskUsd, perDayUsd]).toEqual([0.1, 0.1])
  })

  it('is nothing at all when somebody has said zero', () => {
    expect(limits({ department: { perDayUsd: 0 } }).perDayUsd).toBe(0)
  })

  it('is only the tools that nobody above forbids', () => {
    expect(limits({ organization: { forbiddenTools: ['mail.reply'] } }).tools).toEqual([
      'documents.search',
    ])
    expect(
      limits({
        organization: { forbiddenTools: ['mail.reply'] },
        department: { forbiddenTools: ['documents.search'] },
      }).tools,
    ).toEqual([])
  })
})

describe('money', () => {
  it.each([
    [0.000_000_1, 0.000_001],
    [0.123_456_1, 0.123_457],
    [0.1, 0.1],
    // It is a little over in the way a computer keeps it, and nobody has spent that.
    [0.1 + 0.2, 0.3],
    [0, 0],
  ])('is rounded up, or thousands of tiny calls would cost nothing: %s', (usd, kept) => {
    expect(roundUp(usd)).toBe(kept)
  })
})

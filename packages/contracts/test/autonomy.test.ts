import { describe, expect, it } from 'vitest'
import { AUTONOMY_RULES, type AutonomyLevel, effectiveAutonomy } from '../src/index.ts'

const level = (
  autonomy: AutonomyLevel['autonomy'],
  ceiling: AutonomyLevel['ceiling'] = null,
): AutonomyLevel => ({ autonomy, ceiling })

describe('effective autonomy', () => {
  it('is supervised when nobody has said anything', () => {
    expect(effectiveAutonomy([])).toBe('supervised')
    expect(effectiveAutonomy([level(null), level(null), level(null)])).toBe('supervised')
  })

  it('takes the most specific value, also when it is lower', () => {
    expect(effectiveAutonomy([level('supervised'), level('semiautonomous')])).toBe('semiautonomous')
    expect(effectiveAutonomy([level('autonomous'), level(null), level('blocked')])).toBe('blocked')
  })

  it('never goes over a ceiling set above, however specific the value is', () => {
    expect(effectiveAutonomy([level('supervised', 'semiautonomous'), level('autonomous')])).toBe(
      'semiautonomous',
    )
  })

  it('lets a level below lower the ceiling, never raise it', () => {
    const company = level('supervised', 'supervised')
    expect(effectiveAutonomy([company, level(null, 'autonomous'), level('autonomous')])).toBe(
      'supervised',
    )
    expect(effectiveAutonomy([level(null), level(null, 'blocked'), level('autonomous')])).toBe(
      'blocked',
    )
  })

  it('asks about everything that leaves, deletes or spends unless somebody has said otherwise', () => {
    const { external, delete: removal, spend } = AUTONOMY_RULES[effectiveAutonomy([])]
    expect([external, removal, spend]).toEqual(['ask', 'ask', 'ask'])
  })

  it('gives each step up at least what the one below had', () => {
    const strictness = { refuse: 0, ask: 1, ask_new: 2, allow: 3 }
    const rows = Object.values(AUTONOMY_RULES)
    for (const [index, row] of rows.entries()) {
      const below = rows[index - 1]
      if (!below) continue
      for (const effect of Object.keys(row) as (keyof typeof row)[]) {
        expect(strictness[row[effect]]).toBeGreaterThanOrEqual(strictness[below[effect]])
      }
    }
  })
})

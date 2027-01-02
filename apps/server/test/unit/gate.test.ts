import type { ActionEffect, Autonomy, DataUsed } from '@office/contracts'
import { describe, expect, it } from 'vitest'
import { type Asked, judge } from '../../src/modules/approvals/rules.ts'

// The gate by itself (ADR 008): what it answers to each combination, and which rule does.

const THREAD = 'hilo-1'
const data = (fields: Partial<DataUsed> = {}): DataUsed => ({
  kind: 'document',
  id: 'doc-1',
  label: 'Tarifa',
  sensitivity: 'internal',
  trusted: true,
  ...fields,
})
const fromOutside = data({ kind: 'mail', id: THREAD, sensitivity: 'sensitive', trusted: false })

const asked = (fields: Partial<Asked>): Asked => ({
  effect: 'external',
  isForbidden: false,
  isGranted: true,
  dataUsed: [],
  answering: null,
  isNew: false,
  usd: 1,
  leftUsd: 1,
  autonomy: 'autonomous',
  ...fields,
})
const say = (fields: Partial<Asked>) => {
  const verdict = judge(asked(fields))
  return verdict.answer === 'allow' ? 'allow' : `${verdict.answer} ${verdict.rule}`
}

/** Written by hand, and not worked out from `AUTONOMY_RULES`: that is what it is here to look at. */
const TABLE = `
  effect   | autonomy       | to somebody known | for the first time | rule of two broken
  read     | blocked        | allow             | allow              | allow
  read     | supervised     | allow             | allow              | allow
  read     | semiautonomous | allow             | allow              | allow
  read     | autonomous     | allow             | allow              | allow
  internal | blocked        | refuse autonomy   | refuse autonomy    | refuse autonomy
  internal | supervised     | allow             | allow              | allow
  internal | semiautonomous | allow             | allow              | allow
  internal | autonomous     | allow             | allow              | allow
  external | blocked        | refuse autonomy   | refuse autonomy    | refuse autonomy
  external | supervised     | ask autonomy      | ask autonomy       | ask rule_of_two
  external | semiautonomous | allow             | ask new_recipient  | ask rule_of_two
  external | autonomous     | allow             | allow              | ask rule_of_two
  delete   | blocked        | refuse autonomy   | refuse autonomy    | refuse autonomy
  delete   | supervised     | ask autonomy      | ask autonomy       | ask autonomy
  delete   | semiautonomous | ask autonomy      | ask autonomy       | ask autonomy
  delete   | autonomous     | allow             | allow              | allow
  spend    | blocked        | refuse autonomy   | refuse autonomy    | refuse autonomy
  spend    | supervised     | ask autonomy      | ask autonomy       | ask autonomy
  spend    | semiautonomous | ask autonomy      | ask autonomy       | ask autonomy
  spend    | autonomous     | allow             | allow              | allow
`
const [, ...rows] = TABLE.trim()
  .split('\n')
  .map((line) => line.split('|').map((cell) => cell.trim()))

const SITUATIONS: Partial<Asked>[] = [
  { isNew: false },
  { isNew: true },
  { isNew: true, dataUsed: [data(), fromOutside] },
]
const MONEY: { usd: number | null; leftUsd: number | null; isEnough: boolean }[] = [
  { usd: 0.1, leftUsd: 0.1, isEnough: true },
  { usd: null, leftUsd: 1, isEnough: false },
  { usd: 0.1, leftUsd: null, isEnough: false },
  { usd: 0.11, leftUsd: 0.1, isEnough: false },
  { usd: Number.NaN, leftUsd: 1, isEnough: false },
  { usd: -1, leftUsd: 1, isEnough: false },
]

describe('the table of the gate', () => {
  it('has every effect with every level of autonomy', () => {
    expect(new Set(rows.map(([effect, autonomy]) => `${effect} ${autonomy}`)).size).toBe(5 * 4)
  })

  it.each(rows)('%s, %s: %s · %s · %s', (...row) => {
    const [effect, autonomy, ...answers] = row as [ActionEffect, Autonomy, ...string[]]
    for (const [column, situation] of SITUATIONS.entries()) {
      for (const isForbidden of [false, true]) {
        for (const isGranted of [true, false]) {
          for (const { isEnough, ...money } of MONEY) {
            const fields = { effect, autonomy, isForbidden, isGranted, ...money, ...situation }
            // In the order of the brief. Money is only looked at in what spends it.
            const expected = isForbidden
              ? 'refuse forbidden'
              : !isGranted
                ? 'refuse permission'
                : effect === 'spend' && !isEnough
                  ? 'refuse budget'
                  : answers[column]
            expect(say(fields), JSON.stringify(fields)).toBe(expected)
          }
        }
      }
    }
  })
})

describe('a no', () => {
  it('always wins over a question, even when the question comes first', () => {
    // The rule of two goes before autonomy, and one that is blocked does not get to ask for permission.
    const dataUsed = [data(), fromOutside]
    expect(say({ autonomy: 'blocked', dataUsed })).toBe('refuse autonomy')
    expect(say({ autonomy: 'blocked', dataUsed, isForbidden: true })).toBe('refuse forbidden')
  })
})

describe('the rule of two', () => {
  it('needs the three things at once', () => {
    expect(say({ dataUsed: [data()] })).toBe('allow')
    expect(say({ dataUsed: [data({ trusted: false, sensitivity: 'public' })] })).toBe('allow')
    expect(say({ dataUsed: [data(), fromOutside], effect: 'internal' })).toBe('allow')
    expect(say({ dataUsed: [data(), fromOutside] })).toBe('ask rule_of_two')
  })

  it('counts whoever is answered as having been read, also when nobody wrote it down', () => {
    expect(say({ dataUsed: [data()], answering: THREAD })).toBe('ask rule_of_two')
  })

  it('does not protect from a client what that same client wrote', () => {
    expect(say({ dataUsed: [fromOutside], answering: THREAD })).toBe('allow')
    expect(say({ dataUsed: [fromOutside], answering: 'otro-hilo' })).toBe('ask rule_of_two')
  })
})

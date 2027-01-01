import {
  type ActionEffect,
  AUTONOMY_RULES,
  type Autonomy,
  breaksRuleOfTwo,
  type DataUsed,
} from '@office/contracts'
import type { Approval } from '@office/contracts/api'

/** All that the gate looks at, as it is at that moment. */
export interface Asked {
  effect: ActionEffect
  /** By the company or by the department of the agent. */
  isForbidden: boolean
  /** Whether the agent itself has been allowed to use it. */
  isGranted: boolean
  /** Everything that it had in front, also what comes from earlier steps. */
  dataUsed: readonly DataUsed[]
  /** The thread that it answers, when it answers somebody from outside. */
  answering: string | null
  /** Whether it is the first time that it addresses whoever this is for. */
  isNew: boolean
  /** What it spends by itself, which is not what it costs to think about it. Null when it does not say. */
  usd: number | null
  /** What can still be spent in the task, the department and the day. Null when it is not known. */
  leftUsd: number | null
  autonomy: Autonomy
}

export type AskingRule = Approval['rule']
export type RefusingRule = 'forbidden' | 'permission' | 'budget' | 'autonomy'
export type Verdict =
  | { answer: 'allow' }
  | { answer: 'ask'; rule: AskingRule }
  | { answer: 'refuse'; rule: RefusingRule }

const ALLOW: Verdict = { answer: 'allow' }
const ask = (rule: AskingRule): Verdict => ({ answer: 'ask', rule })
const refuse = (rule: RefusingRule): Verdict => ({ answer: 'refuse', rule })

/** In the order of ADR 008. The approval of a person, which goes last, is what comes out of an `ask`. */
const RULES: readonly ((asked: Asked) => Verdict)[] = [
  ({ isForbidden }) => (isForbidden ? refuse('forbidden') : ALLOW),
  ({ isGranted }) => (isGranted ? ALLOW : refuse('permission')),
  ({ effect, dataUsed, answering }) =>
    breaksRuleOfTwo(effect, dataUsed, answering) ? ask('rule_of_two') : ALLOW,
  ({ effect, usd, leftUsd }) =>
    effect !== 'spend' || fits(usd, leftUsd) ? ALLOW : refuse('budget'),
  ({ effect, autonomy, isNew }) => {
    switch (AUTONOMY_RULES[autonomy][effect]) {
      case 'allow':
        return ALLOW
      case 'ask':
        return ask('autonomy')
      case 'ask_new':
        return isNew ? ask('new_recipient') : ALLOW
      case 'refuse':
        return refuse('autonomy')
    }
  },
]

/** What does not say how much it spends does not fit, nor does what is not an amount. */
const fits = (usd: number | null, leftUsd: number | null) =>
  usd !== null && leftUsd !== null && usd >= 0 && usd <= leftUsd

/**
 * What the gate answers, and the rule that answers it. All of them are looked at: a no always wins over a
 * question, or one that is blocked would end up asking for permission instead of keeping still. Of several that
 * say the same, the first one speaks.
 */
export function judge(asked: Asked): Verdict {
  const answers = RULES.map((rule) => rule(asked))
  const first = (answer: Verdict['answer']) => answers.find((one) => one.answer === answer)
  return first('refuse') ?? first('ask') ?? ALLOW
}

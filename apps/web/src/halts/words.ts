import type { Halt, HaltScope } from '@office/contracts/api'

export const isSameScope = (one: HaltScope, other: HaltScope) =>
  one.type === other.type &&
  (one.type === 'organization' || (other.type !== 'organization' && one.id === other.id))

/** Who a stop is about, as it goes in a sentence. One agent is «lo», and several are «los». */
export function wordsOf({ type }: HaltScope, name: string) {
  const isOne = type === 'agent'
  return {
    who: isOne ? name : type === 'department' ? `los agentes de ${name}` : 'los agentes',
    has: isOne ? 'se ha' : 'se han',
    it: isOne ? 'lo' : 'los',
    isOne,
  }
}
export const capital = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

/** «Lo ha parado Nuria Campos: «Está de pruebas»». Not since when: nobody is being timed (section 12). */
export const whoStopped = ({ by, reason, scope }: Halt) =>
  `${scope.type === 'agent' ? 'Lo' : 'Los'} ha parado ${by.label}${reason ? `: «${reason}»` : '.'}`

/** Who can start it again, for whoever cannot. */
export const askWhom = ({ by, level }: Halt) =>
  `Pídeselo a ${by.label} o a quien lleva ${level === 'organization' ? 'la empresa' : 'el departamento'}.`

/** What lifting some stops does: who goes on, and who stays still because there is another one on them. */
export function afterLifting(halts: readonly Halt[], lifted: readonly Halt[]) {
  const stay = new Set(
    halts.filter((halt) => !lifted.includes(halt)).flatMap(({ agentIds }) => agentIds),
  )
  const reached = [...new Set(lifted.flatMap(({ agentIds }) => agentIds))]
  return {
    goOn: reached.filter((id) => !stay.has(id)),
    stay: reached.filter((id) => stay.has(id)),
  }
}

import { TOOLS, type ToolName } from '@office/contracts'
import type { AskingRule, RefusingRule } from './rules.ts'

const called = (tool: ToolName) => `«${TOOLS[tool].label}»`

/** For the agent that has asked for it, which has to go on without it. */
export function toldAgent(rule: RefusingRule, tool: ToolName): string {
  switch (rule) {
    case 'forbidden':
      return `Aquí nadie puede usar ${called(tool)}: no lo permiten los límites de la empresa o los de tu departamento.`
    case 'permission':
      return `Ya no tienes permiso para ${called(tool)}.`
    case 'budget':
      return `${called(tool)} gasta dinero, y no dice cuánto o no cabe en el presupuesto.`
    case 'autonomy':
      return `Estás bloqueado: puedes consultar, pero no usar ${called(tool)}.`
  }
}

/** For people, of what was going to be done and the gate does not let through any more. */
export function toldPeople(rule: RefusingRule, tool: ToolName): string {
  switch (rule) {
    case 'forbidden':
      return `Ahora los límites de la empresa o los de su departamento no permiten ${called(tool)}.`
    case 'permission':
      return `El agente ya no tiene permiso para ${called(tool)}, o ya no existe.`
    case 'budget':
      return 'Gasta dinero, y no dice cuánto o no cabe en el presupuesto.'
    case 'autonomy':
      return 'El agente está bloqueado.'
  }
}

/** Why a person has to look at it. */
export const RULE_TEXT: Record<AskingRule, string> = {
  autonomy: 'Con su nivel de autonomía, el agente tiene que pedir permiso para esto.',
  new_recipient: 'Es la primera vez que un agente se dirige a este destinatario.',
  rule_of_two:
    'El agente ha leído algo escrito fuera, tenía delante datos de la empresa y esto sale fuera. Con las tres cosas a la vez siempre se pide permiso.',
}

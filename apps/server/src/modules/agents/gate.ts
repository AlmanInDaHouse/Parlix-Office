import { AUTONOMY_RULES, TOOLS, ToolName } from '@office/contracts'
import type { OrgTx } from '../../db/index.ts'
import { effectiveLimits } from './limits.ts'
import { readLevels } from './policy.ts'

/**
 * Whether an agent may use a tool right now, or why not, for the model to know. It is looked at again each
 * time: the tool may have been taken away, or its autonomy cut, since the turn began.
 *
 * What would leave the company is always turned down: it needs somebody to approve it, and that arrives with
 * spec 301, which puts its gate here.
 */
export async function mayUse(
  tx: OrgTx,
  agentId: string,
  tool: string,
): Promise<{ allowed: true } | { allowed: false; why: string }> {
  const no = (why: string) => ({ allowed: false, why }) as const
  const name = ToolName.safeParse(tool)
  if (!name.success) return no('No tienes ninguna herramienta que se llame así.')
  const found = await readLevels(tx, agentId)
  if (!found) throw new Error(`No existe el agente ${agentId}`)
  const { tools, autonomy } = effectiveLimits(found.levels)
  const { label, effect } = TOOLS[name.data]
  if (!tools.includes(name.data)) return no(`Ya no tienes permiso para «${label}».`)
  if (effect !== 'read' && effect !== 'internal') {
    return no(
      `«${label}» sale de la empresa y hace falta que una persona lo apruebe. Parlix todavía no sabe pedirlo, así que no se hace. Dilo al terminar.`,
    )
  }
  if (AUTONOMY_RULES[autonomy][effect] === 'refuse') {
    return no(`Estás bloqueado: puedes consultar, pero no usar «${label}».`)
  }
  return { allowed: true }
}

import { type DataUsed, TOOLS, type ToolName } from '@office/contracts'
import type { OrgTx } from '../../db/index.ts'
import { readPowers } from '../agents/index.ts'
import type { Prepared } from './outside.ts'
import { judge, type Verdict } from './rules.ts'

/** What is not known about whoever it is for. To the gate, that is somebody that nobody knows. */
const NOT_KNOWN: Pick<Prepared, 'isNew' | 'answering'> = { isNew: true, answering: null }

/**
 * The gate (ADR 008): whether an agent may use a tool right now, with what it has in front. Every tool goes
 * through here each time that it is used, the ones that only read too, and one that is carried out later goes
 * through again then: it may have been taken away, or its autonomy cut, since it was asked for.
 *
 * It waits for nobody and changes nothing. If it throws, nobody has been let through.
 */
export async function askGate(
  tx: OrgTx,
  agentId: string,
  tool: ToolName,
  {
    dataUsed,
    isNew,
    answering,
  }: { dataUsed: readonly DataUsed[] } & Pick<Prepared, 'isNew' | 'answering'>,
): Promise<Verdict> {
  const powers = await readPowers(tx, agentId)
  if (!powers) return { answer: 'refuse', rule: 'permission' }
  return judge({
    effect: TOOLS[tool].effect,
    isForbidden: powers.forbidden.has(tool),
    isGranted: powers.granted.has(tool),
    dataUsed,
    isNew,
    answering,
    // There is no tool that spends. The first one will have to say how much, and until then it does not fit.
    usd: null,
    leftUsd: null,
    autonomy: powers.autonomy,
  })
}

/** Whether it may use it at all, whoever it is for. */
export const askFirst = (
  tx: OrgTx,
  agentId: string,
  tool: ToolName,
  dataUsed: readonly DataUsed[],
) => askGate(tx, agentId, tool, { dataUsed, ...NOT_KNOWN })

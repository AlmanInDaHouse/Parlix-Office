import * as z from 'zod'
import { Id, JsonValue } from './common.ts'

export const ACTION_SCHEMA = 'action/1'

export const ActionEffect = z.enum(['read', 'internal', 'external', 'delete', 'spend'])
export type ActionEffect = z.infer<typeof ActionEffect>

/** One piece of data the agent relied on. It feeds the approval card and the rule of two. */
export const DataUsed = z.strictObject({
  kind: z.enum(['mail', 'document', 'client', 'person', 'responsibility', 'device', 'task']),
  id: Id,
  label: z.string().min(1).max(200),
  sensitivity: z.enum(['public', 'internal', 'sensitive']),
  /** False for anything written outside the company: mails, uploaded files, imported inventories. */
  trusted: z.boolean(),
})
export type DataUsed = z.infer<typeof DataUsed>

export const Action = z.strictObject({
  schema: z.literal(ACTION_SCHEMA),
  tool: z
    .string()
    .max(80)
    .regex(/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)*$/),
  args: z.record(z.string(), JsonValue),
  effect: ActionEffect,
  /** Why the agent wants to do it, in words the approver understands. */
  reason: z.string().min(1).max(1000),
  dataUsed: z.array(DataUsed).max(100),
})
export type Action = z.infer<typeof Action>

/**
 * Stable text of what a person approves: same tool and same arguments give the same text, whatever
 * the key order. The server hashes it, and any later change asks for a new approval.
 */
export function canonicalActionContent(action: Pick<Action, 'tool' | 'args' | 'effect'>): string {
  return canonicalJson({ tool: action.tool, effect: action.effect, args: action.args })
}

export function canonicalJson(value: JsonValue): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const entries = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key] ?? null)}`)
    return `{${entries.join(',')}}`
  }
  return JSON.stringify(value)
}

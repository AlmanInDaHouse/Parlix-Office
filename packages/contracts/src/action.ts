import * as z from 'zod'
import { Id, JsonValue } from './common.ts'

export const ACTION_SCHEMA = 'action/1'

export const ActionEffect = z.enum(['read', 'internal', 'external', 'delete', 'spend'])
export type ActionEffect = z.infer<typeof ActionEffect>

/**
 * One piece of data the agent relied on. It feeds the approval card and the rule of two. Tools write
 * it down as they return it and the compiler as it puts it in the context, the reading of a mail
 * included. A turn that gets what an earlier one left done inherits its data.
 */
export const DataUsed = z.strictObject({
  kind: z.enum(['mail', 'document', 'client', 'person', 'responsibility', 'device', 'task']),
  /** For a mail, the thread it belongs to. */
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
  /**
   * What code adds to the arguments: for a mail, who gets it, the subject, the sentence that says an
   * AI is writing and the signature. It is approved together with them. Empty when nothing is added.
   */
  resolved: z.record(z.string(), JsonValue),
  effect: ActionEffect,
  /** Why it has to be done, in the agent's words. Whoever approves has to know they are its own. */
  reason: z.string().min(1).max(1000),
  dataUsed: z.array(DataUsed).max(100),
})
export type Action = z.infer<typeof Action>

/**
 * Stable text of what a person approves: everything that will happen gives the same text, whatever
 * the key order. The server hashes it, and any later change asks for a new approval.
 */
export function canonicalActionContent(
  action: Pick<Action, 'tool' | 'args' | 'resolved' | 'effect'>,
): string {
  const { tool, effect, args, resolved } = action
  return canonicalJson({ tool, effect, args, resolved })
}

/**
 * Rule of two (ADR 008): something written outside, something that is not public and a way out, all
 * in the same turn. It looks at what the turn has really used; the marks of `TOOLS` only say what
 * each one could bring. Whoever answers somebody from outside has read them, so that always counts,
 * whether it was written down or not. What a client wrote is no secret for that same client: the
 * thread that is being answered is not something to protect.
 */
export const breaksRuleOfTwo = (
  effect: ActionEffect,
  dataUsed: readonly DataUsed[],
  answering: string | null = null,
) =>
  effect === 'external' &&
  (answering !== null || dataUsed.some(({ trusted }) => !trusted)) &&
  dataUsed.some(
    ({ kind, id, sensitivity }) =>
      sensitivity !== 'public' && !(kind === 'mail' && id === answering),
  )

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

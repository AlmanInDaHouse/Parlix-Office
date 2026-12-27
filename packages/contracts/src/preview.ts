import type { Action } from './action.ts'
import type { JsonValue } from './common.ts'
import { MailEnvelope, TOOLS } from './tools.ts'

export type ActionPreview =
  | {
      kind: 'mail'
      threadId: string
      from: string
      to: string
      subject: string
      notice: string | null
      body: string
      signature: string
    }
  | { kind: 'fields'; fields: { label: string; value: string }[] }

const MailReply = TOOLS['mail.reply'].input.omit({ reason: true }).extend(MailEnvelope.shape)

/**
 * An action ready to be read. It is made of nothing but what `canonicalActionContent` covers, so
 * what a person sees is what they approve. If there is no way of drawing it, every field is shown
 * as it is: ugly is better than hidden.
 */
export function previewOf({
  tool,
  args,
  resolved,
}: Pick<Action, 'tool' | 'args' | 'resolved'>): ActionPreview {
  const content: Record<string, JsonValue> = { ...args, ...resolved }
  if (tool === 'mail.reply') {
    const mail = MailReply.safeParse(content)
    if (mail.success) return { kind: 'mail', ...mail.data }
  }
  return {
    kind: 'fields',
    fields: Object.entries(content).map(([label, value]) => ({
      label,
      value: typeof value === 'string' ? value : JSON.stringify(value),
    })),
  }
}

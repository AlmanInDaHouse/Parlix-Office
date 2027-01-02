import type { OutgoingMessage } from './message.ts'

export interface MailDraft {
  to: string
  subject: string
  paragraphs: string[]
  action?: { label: string; url: string }
  /** Small print: why this arrives and what to do if it was not expected. */
  closing: string
}

/** Every mail of the product, in Spanish, as text and as HTML. Names in it are text, never markup. */
export function composeMail({ to, subject, paragraphs, action, closing }: MailDraft) {
  const link = action && `${action.label}:\n${action.url}`
  const button =
    action &&
    `<p style="margin:28px 0"><a href="${asText(action.url)}" style="background:#22303c;color:#ffffff;padding:12px 20px;border-radius:6px;text-decoration:none">${asText(action.label)}</a></p>
<p style="color:#5c6670;font-size:13px">Si el botón no funciona, copia esta dirección en el navegador:<br>${asText(action.url)}</p>`
  return {
    kind: 'mail',
    to,
    subject: composeSubject(subject),
    text: [...paragraphs, link, closing].filter(Boolean).join('\n\n'),
    html: `<!doctype html>
<html lang="es"><body style="margin:0;padding:32px;background:#f4f2ee;color:#22303c;font:16px/1.5 Arial,sans-serif">
<div style="max-width:520px;margin:0 auto;background:#ffffff;padding:32px;border-radius:10px">
${paragraphs.map((paragraph) => `<p>${asText(paragraph).replaceAll('\n', '<br>\n')}</p>`).join('\n')}
${button ?? ''}
<p style="color:#5c6670;font-size:13px">${asText(closing)}</p>
</div></body></html>`,
  } satisfies OutgoingMessage
}

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}
/** As it is written in a page for it to be read as it is. */
export const asText = (text: string) => text.replace(/[&<>"']/g, (char) => ENTITIES[char] ?? char)

/**
 * Without control characters nor any other that nobody sees, like those that turn the direction of the text around.
 * Nor `=?`, with which a mail says that what follows is written in another way: whoever gets it would read something
 * else.
 *
 * Whoever shows somebody the subject of a mail before it is composed shows this, and composing it again gives the
 * same: what is approved is what will be read.
 */
export const composeSubject = (text: string) =>
  text
    .replace(/[\p{Cc}\p{Cf}\p{DI}\p{Zl}\p{Zp}]+/gu, ' ')
    .replaceAll('=?', '= ?')
    .replace(/ {2,}/g, ' ')
    .trim()
    .slice(0, 150)
    // Without half a letter at the end, nor the space that was before it.
    .replace(/[\uD800-\uDBFF]$/, '')
    .trimEnd()

import { checkProfileText } from '@office/contracts'
import { ApiFailure, type Issue } from '../../http/failure.ts'

/** A free text, where the request brings it and what people call it. */
export interface FreeText {
  path: string[]
  label: string
  text: string | null | undefined
}

/**
 * Stops what looks like somebody's health, their life or what others think of them (section 12), unless
 * whoever saves it has read the warnings and says that they do not apply. Then it gives back where they
 * were, to leave it written. Never what they said.
 */
export function readWarnings(texts: readonly FreeText[], isAcknowledged: boolean): string[] {
  const warned = texts.flatMap(({ path, label, text }) => {
    const findings = checkProfileText(text ?? '')
    return findings.length > 0 ? [{ path, label, findings }] : []
  })
  if (warned.length > 0 && !isAcknowledged) {
    const issues = warned.flatMap(({ path, findings }): Issue[] =>
      findings.map(({ excerpt, message }) => ({ path, message: `«${excerpt}»: ${message}` })),
    )
    throw new ApiFailure(
      'sensitive_text',
      'Hay algo que parece contar la vida de una persona, y aquí solo va su trabajo. Cámbialo o, si no es lo que parece, confirma que lo has leído.',
      issues,
    )
  }
  return warned.map(({ label }) => label)
}

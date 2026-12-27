import type * as z from 'zod'

/**
 * What a person reads next to a wrong field. Zod has Spanish of its own, but it says «se esperaba que
 * texto tuviera >=1 caracteres». A message written in the contract always wins over this one.
 */
export const explainIssue: z.core.$ZodErrorMap = (issue) => {
  const measures = issue.code === 'too_small' || issue.code === 'too_big' ? issue.origin : null
  switch (issue.code) {
    case 'too_small':
      if (measures === 'string') {
        return issue.minimum === 1
          ? 'No puede quedar vacío.'
          : `Necesita al menos ${issue.minimum} caracteres.`
      }
      return measures === 'array'
        ? `Hacen falta al menos ${issue.minimum}.`
        : `No puede ser menor que ${issue.minimum}.`
    case 'too_big':
      if (measures === 'string') return `No puede pasar de ${issue.maximum} caracteres.`
      return measures === 'array'
        ? `No puede haber más de ${issue.maximum}.`
        : `No puede ser mayor que ${issue.maximum}.`
    case 'invalid_format':
      return issue.format === 'email'
        ? 'No parece una dirección de correo.'
        : 'No tiene el formato que toca.'
    case 'invalid_type':
      return issue.input === undefined ? 'Falta este dato.' : 'No es del tipo que toca.'
    case 'invalid_value':
      return 'No es una de las opciones.'
    case 'unrecognized_keys':
      return `No se admite ${issue.keys.map((key) => `«${key}»`).join(', ')}.`
    default:
      return 'No es válido.'
  }
}

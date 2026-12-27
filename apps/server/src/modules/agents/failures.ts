import { ApiFailure, type Issue } from '../../http/failure.ts'

/** A field that cannot be like that. Whoever reads the message does not always see the field. */
export const invalid = (field: string, message: string) => refused([{ path: [field], message }])

export const refused = (issues: Issue[]) =>
  new ApiFailure(
    'invalid',
    issues.length === 1 && issues[0]
      ? issues[0].message
      : 'Hay varias cosas que pasan de lo que se da más arriba.',
    issues,
  )

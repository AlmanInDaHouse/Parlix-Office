import { ApiFailure, type Issue } from '../../http/failure.ts'

/** A field that cannot be like that. Whoever reads the message does not always see the field. */
export const invalid = (field: string, message: string) => refused([{ path: [field], message }])

/** Three things that are wrong can be read at once. With forty tools, nobody would read the message. */
const SAID_MAX = 3

/** Everything that is wrong, field by field, and the first of it also in the message. */
export const refused = (issues: Issue[]) =>
  new ApiFailure(
    'invalid',
    [
      ...issues.slice(0, SAID_MAX).map(({ message }) => message),
      ...(issues.length > SAID_MAX ? ['Y hay más.'] : []),
    ].join(' '),
    issues,
  )

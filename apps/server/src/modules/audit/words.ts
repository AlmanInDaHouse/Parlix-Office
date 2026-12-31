import type { AuditEntry } from '@office/contracts/api'

type Details = AuditEntry['details']

/** What somebody has given a name to: «Ventas». The name of a person goes without anything around. */
export const quoted = (name: string) => `«${name}»`

/** «de Ventas a Soporte». */
export const fromTo = (before: string, after: string) => `de ${before} a ${after}`

/** What is no longer the same in something that was said in the same way before and after. */
export const changesIn = (before: Details, after: Details): Details =>
  after.flatMap(({ label, value }, index) => {
    const old = before[index]?.value ?? ''
    return old === value ? [] : [{ label, value: fromTo(old, value) }]
  })

const list = new Intl.ListFormat('es')
/** «Ventas, Soporte e Informática», or what is said when there is none. */
export const enumerated = (names: readonly string[], none: string) =>
  names.length > 0 ? list.format(names) : none

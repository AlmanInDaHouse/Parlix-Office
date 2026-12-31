/** It is written by hand, and it is the only text of a record that nobody checks for anything else. */
export function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('es', { timeZone: name })
    return true
  } catch {
    return false
  }
}

/** Joins class names and leaves out the ones that do not apply. */
export const cx = (...parts: (string | false | null | undefined)[]) =>
  parts.filter(Boolean).join(' ')

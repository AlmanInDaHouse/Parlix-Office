const measure = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 2 })
const date = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' })
const hour = new Intl.DateTimeFormat('es-ES', { hour: 'numeric', minute: '2-digit' })

/** How big something is, in metres and as a plan says it: «22 × 15 m». */
export const size = (width: number, depth: number) =>
  `${measure.format(width)} × ${measure.format(depth)} m`

/** «7 dic 2026». */
export const day = (iso: string) => date.format(new Date(iso))

/** «18:40». */
export const time = (at: number) => hour.format(at)

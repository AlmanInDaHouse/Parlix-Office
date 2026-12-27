const whole = new Intl.NumberFormat('es-ES', { maximumFractionDigits: 0 })
const exact = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const date = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' })
const thisYear = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short' })
const hour = new Intl.DateTimeFormat('es-ES', { hour: 'numeric', minute: '2-digit' })

/** As in a plan: «22», but «4,60». */
const measure = (value: number) => (Number.isInteger(value) ? whole : exact).format(value)

/** How big something is, in metres: «22 × 15 m», «1,60 × 0,80 m». */
export const size = (width: number, depth: number) => `${measure(width)} × ${measure(depth)} m`

export const meters = (value: number) => `${measure(value)} m`

/** «25 m²», «12,25 m²». */
export const area = (squareMeters: number) => `${measure(squareMeters)} m²`

/** «7 dic 2026». */
export const day = (iso: string) => date.format(new Date(iso))

/** «18:40». */
export const time = (at: number) => hour.format(at)

/** After «desde»: «las 18:40», and if it was not today, «el 7 dic a las 18:40». */
export function since(iso: string, now = Date.now()) {
  const at = new Date(iso)
  const clock = `${at.getHours() === 1 ? 'la' : 'las'} ${time(at.getTime())}`
  if (day(iso) === date.format(now)) return clock
  return `el ${at.getFullYear() === new Date(now).getFullYear() ? thisYear.format(at) : day(iso)} a ${clock}`
}

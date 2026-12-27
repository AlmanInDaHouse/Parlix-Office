/** Millionths of a dollar, which is what the database keeps: whole numbers, that add up exactly. */
export const micros = (usd: number) => Math.round(usd * 1e6)

/** Always up, so that thousands of tiny calls do not end up costing nothing. */
export const roundUp = (usd: number) => Math.ceil(Number((usd * 1e6).toFixed(3))) / 1e6

const format = new Intl.NumberFormat('es-ES', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
})
/** «0,25 $». */
export const dollars = (usd: number) => `${format.format(usd)} $`

// The money of an offer, in cents and with whole numbers: they add up exactly, and decimals do not.

/** 620.5 → 62050. Null when it has more decimals than that: rounding it would be changing it. */
export function toUnits(value: number, decimals: number): bigint | null {
  const written = value.toFixed(decimals)
  return Number(written) === value ? BigInt(written.replace('.', '')) : null
}
export const toEuros = (cents: bigint) => Number(cents) / 100

/** Half a cent goes up. */
export const divide = (value: bigint, by: bigint) => (value + by / 2n) / by

const inEuros = new Intl.NumberFormat('es-ES', {
  style: 'currency',
  currency: 'EUR',
  useGrouping: 'always',
})
export const money = (cents: bigint) => inEuros.format(toEuros(cents))

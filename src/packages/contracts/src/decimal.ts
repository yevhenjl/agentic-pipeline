// Exact decimals (R3): values are scaled integers (x 10^8). Nothing here touches `number`.

export const SCALE_DIGITS = 8

const SCALE = 10n ** BigInt(SCALE_DIGITS)

/** Parse a decimal string already validated against `DECIMAL_PATTERN` into a bigint scaled by 10^8. */
export function parseScaled(value: string): bigint {
  const [integer = '', fraction = ''] = value.split('.')
  return BigInt(integer) * SCALE + BigInt(fraction.padEnd(SCALE_DIGITS, '0'))
}

/** Canonical decimal string: no trailing fractional zeros and no trailing dot. */
export function formatScaled(value: bigint): string {
  const integer = value / SCALE
  const fraction = (value % SCALE).toString().padStart(SCALE_DIGITS, '0').replace(/0+$/, '')
  return fraction === '' ? integer.toString() : `${integer}.${fraction}`
}

export function compareScaled(a: bigint, b: bigint): -1 | 0 | 1 {
  if (a < b) return -1
  return a > b ? 1 : 0
}

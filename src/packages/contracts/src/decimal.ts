// Exact decimals (R3): values are scaled integers (x 10^8). Nothing here touches `number`.

export const SCALE_DIGITS = 8

export function parseScaled(_value: string): bigint {
  return -1n
}

export function formatScaled(_value: bigint): string {
  return ''
}

export function compareScaled(_a: bigint, _b: bigint): -1 | 0 | 1 {
  return 0
}

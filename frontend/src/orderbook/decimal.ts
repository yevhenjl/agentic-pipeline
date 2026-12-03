// Prices and sizes are bigint values scaled by 10^8 (D11). No binary floats.

export const SCALE = 8
export const UNIT = 10n ** BigInt(SCALE)

const DECIMAL_PATTERN = /^(0|[1-9][0-9]*)(\.[0-9]{1,8})?$/

/** Parses a decimal string (D4 format) to a bigint scaled by 10^8, or null if the format is invalid. */
export function parseDecimal(text: string): bigint | null {
  const match = DECIMAL_PATTERN.exec(text)
  if (match === null) {
    return null
  }
  const whole = BigInt(match[1] ?? '0')
  const fraction = (match[2] ?? '').slice(1).padEnd(SCALE, '0')
  return whole * UNIT + BigInt(fraction === '' ? '0' : fraction)
}

function groupThousands(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

function render(whole: bigint, fraction: string, thousands: boolean): string {
  const wholeText = thousands ? groupThousands(whole.toString()) : whole.toString()
  return fraction === '' ? wholeText : `${wholeText}.${fraction}`
}

/** Formats a non-negative scaled value with exactly `decimals` decimals, rounding half up. */
export function formatFixed(value: bigint, scale: number, decimals: number, thousands: boolean): string {
  let scaled: bigint
  if (decimals >= scale) {
    scaled = value * 10n ** BigInt(decimals - scale)
  } else {
    const divisor = 10n ** BigInt(scale - decimals)
    scaled = (value + divisor / 2n) / divisor
  }
  const outUnit = 10n ** BigInt(decimals)
  const whole = scaled / outUnit
  const fraction = decimals === 0 ? '' : (scaled % outUnit).toString().padStart(decimals, '0')
  return render(whole, fraction, thousands)
}

/** Formats a non-negative scaled value exactly, without trailing zeros but with at least `minDecimals`. */
export function formatExact(value: bigint, scale: number, minDecimals: number, thousands: boolean): string {
  const unit = 10n ** BigInt(scale)
  const whole = value / unit
  let fraction = (value % unit).toString().padStart(scale, '0')
  while (fraction.length > minDecimals && fraction.endsWith('0')) {
    fraction = fraction.slice(0, -1)
  }
  if (fraction.length < minDecimals) {
    fraction = fraction.padEnd(minDecimals, '0')
  }
  return render(whole, fraction, thousands)
}

export function floorToStep(price: bigint, step: bigint): bigint {
  return (price / step) * step
}

export function ceilToStep(price: bigint, step: bigint): bigint {
  return ((price + step - 1n) / step) * step
}

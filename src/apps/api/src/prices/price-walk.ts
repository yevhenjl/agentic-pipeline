// Random walk of one symbol (D20, R3): every step multiplies the price by (1 + u / 10^7) with `u` an integer
// in [-5000, 5000] (that is +-0.05 %) drawn from the injected random source, then rounds to 0.01 half-to-even.
// Everything is bigint arithmetic on prices scaled by 10^8.

const FACTOR_DENOMINATOR = 10_000_000n
const MAX_FACTOR = 5000
/** 0.01 in scaled units (10^8). */
const CENT = 1_000_000n

export class PriceWalk {
  private price: bigint

  /** `random` returns uniform numbers in [0, 1). */
  constructor(
    startScaled: bigint,
    private readonly random: () => number,
  ) {
    this.price = startScaled
  }

  /** Moves to the next price and returns it (scaled by 10^8). */
  step(): bigint {
    const draw = Math.min(2 * MAX_FACTOR, Math.floor(this.random() * (2 * MAX_FACTOR + 1)))
    const factor = BigInt(draw - MAX_FACTOR)
    this.price = roundHalfEvenToCent(this.price * (FACTOR_DENOMINATOR + factor), FACTOR_DENOMINATOR)
    return this.price
  }
}

/** `numerator / denominator` rounded to a multiple of 0.01, ties to the even cent; both operands are positive. */
function roundHalfEvenToCent(numerator: bigint, denominator: bigint): bigint {
  const unit = denominator * CENT
  let cents = numerator / unit
  const twiceRemainder = 2n * (numerator % unit)
  if (twiceRemainder > unit || (twiceRemainder === unit && cents % 2n === 1n)) cents += 1n
  return cents * CENT
}

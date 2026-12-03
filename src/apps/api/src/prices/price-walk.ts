// Stub (filled in by the next commit).

export class PriceWalk {
  constructor(
    private readonly startScaled: bigint,
    private readonly random: () => number,
  ) {}

  /** Next price, scaled by 10^8. */
  step(): bigint {
    void this.random
    return this.startScaled
  }
}

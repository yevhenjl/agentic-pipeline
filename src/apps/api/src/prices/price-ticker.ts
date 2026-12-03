import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import { formatScaled, parseScaled, SYMBOLS, type AlertSymbol } from '@alerts/contracts'
import { APP_DEPS, type AppDeps } from '../common/deps'
import { START_PRICES } from './price-book'
import { PriceService } from './price-service'
import { PriceWalk } from './price-walk'

/** Interval between generated ticks of every symbol (FR-027). */
export const TICK_INTERVAL_MS = 100

/**
 * Random mode price source (D20): every 100 ms each symbol takes one step of its own walk and the tick,
 * stamped by the injected clock, goes through the same ingestion as injected ones. Stops on shutdown.
 */
@Injectable()
export class PriceTicker implements OnModuleInit, OnModuleDestroy {
  private readonly walks: ReadonlyMap<AlertSymbol, PriceWalk>
  private stop: (() => void) | null = null

  constructor(
    @Inject(APP_DEPS) private readonly deps: AppDeps,
    @Inject(PriceService) private readonly prices: PriceService,
  ) {
    this.walks = new Map(SYMBOLS.map((symbol) => [symbol, new PriceWalk(parseScaled(START_PRICES[symbol]), deps.random)]))
  }

  onModuleInit(): void {
    this.stop = this.deps.scheduler.every(TICK_INTERVAL_MS, () => {
      this.emit()
    })
  }

  onModuleDestroy(): void {
    this.stop?.()
    this.stop = null
  }

  private emit(): void {
    const ts = new Date(this.deps.clock.now()).toISOString()
    for (const [symbol, walk] of this.walks) {
      this.prices.ingest({ symbol, price: formatScaled(walk.step()), ts })
    }
  }
}

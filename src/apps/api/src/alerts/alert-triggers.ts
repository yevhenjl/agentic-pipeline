import { parseScaled, type PriceTick } from '@alerts/contracts'
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import { TriggerIndex, type TrackedAlert } from '../engine/trigger-index'
import { PriceService } from '../prices/price-service'
import { StreamHub } from '../stream/stream-hub'
import { UserStates } from './user-states'

/**
 * Runs the trigger engine on every applied tick (FR-024, FR-026): the index yields the crossed alerts in
 * `createdAt`, `id` order; each becomes `triggered` with the tick's price and time and its `alert.triggered`
 * event is journaled. No suspension point inside a tick, so a cancel is processed entirely before or after it (FR-021).
 */
@Injectable()
export class AlertTriggers implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Triggers')
  private unsubscribe: (() => void) | null = null

  constructor(
    @Inject(PriceService) private readonly prices: PriceService,
    @Inject(TriggerIndex) private readonly index: TriggerIndex<TrackedAlert>,
    @Inject(UserStates) private readonly states: UserStates,
    @Inject(StreamHub) private readonly hub: StreamHub,
  ) {}

  onModuleInit(): void {
    this.unsubscribe = this.prices.subscribe((tick) => {
      this.process(tick)
    })
  }

  onModuleDestroy(): void {
    this.unsubscribe?.()
    this.unsubscribe = null
  }

  private process(tick: PriceTick): void {
    for (const tracked of this.index.processTick(tick.symbol, parseScaled(tick.price))) {
      const state = this.states.get(tracked.userId)
      const triggered = state.book.trigger(tracked.id, tick.price, tick.ts)
      if (triggered === null) continue
      this.hub.publish(tracked.userId, state.journal.append('alert.triggered', triggered))
      this.logger.log(`alert triggered user=${tracked.userId} alert=${tracked.id} price=${tick.price}`)
    }
  }
}

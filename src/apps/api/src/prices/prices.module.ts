import { Logger, Module, type DynamicModule, type Provider, type Type } from '@nestjs/common'
import type { PriceMode } from '../config'
import { TriggerIndex } from '../engine/trigger-index'
import { PriceBook } from './price-book'
import { PriceService } from './price-service'
import { PriceTicker } from './price-ticker'
import { TestTicksController } from './test-ticks.controller'

/**
 * Price source and trigger index. The mode decides what exists (FR-029, D22): `random` runs the generator and has
 * no test endpoint; `manual` has no generator and registers `POST /__test/ticks`. Exports what the alerts side needs.
 */
@Module({})
export class PricesModule {
  static register(mode: PriceMode): DynamicModule {
    const providers: Provider[] = [
      { provide: PriceBook, useFactory: () => new PriceBook() },
      {
        provide: PriceService,
        useFactory: (book: PriceBook) => new PriceService(book, new Logger(PriceService.name)),
        inject: [PriceBook],
      },
      { provide: TriggerIndex, useFactory: () => new TriggerIndex() },
    ]
    const controllers: Type<unknown>[] = []
    if (mode === 'random') providers.push(PriceTicker)
    else controllers.push(TestTicksController)
    // Global: the alerts side (level check) injects the same `PriceBook` the price service updates (ADR-0004).
    return { module: PricesModule, global: true, providers, controllers, exports: [PriceBook, PriceService, TriggerIndex] }
  }
}

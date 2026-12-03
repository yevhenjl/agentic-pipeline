// Stub (filled in by the next commit): only the price book is provided, no ticker and no test endpoint yet.

import { Module, type DynamicModule } from '@nestjs/common'
import type { PriceMode } from '../config'
import { PriceBook } from './price-book'

@Module({})
export class PricesModule {
  static register(_mode: PriceMode): DynamicModule {
    return { module: PricesModule, providers: [{ provide: PriceBook, useFactory: () => new PriceBook() }], exports: [PriceBook] }
  }
}

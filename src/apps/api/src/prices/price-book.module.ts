import { Module } from '@nestjs/common'
import { PriceBook, START_PRICES } from './price-book'

/** The one `PriceBook` of the process: alerts read it, the price service (ticket 03) writes it. */
@Module({
  providers: [{ provide: PriceBook, useFactory: () => new PriceBook(START_PRICES) }],
  exports: [PriceBook],
})
export class PriceBookModule {}

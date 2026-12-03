import { Controller, HttpCode, Inject, Post, Req } from '@nestjs/common'
import type { IncomingMessage } from 'node:http'
import { ApiError } from '../common/api-error'
import { PriceService } from './price-service'

const INVALID_JSON = [{ path: '', message: 'Body must be valid JSON' }]

/** The raw body parsed as JSON; the Nest body parser is off (R6). */
async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)))
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
  } catch {
    throw new ApiError(422, 'validation_failed', 'Request body is not valid', { issues: INVALID_JSON })
  }
}

/** Manual mode only (FR-029, D22): registered by `PricesModule` only when the price mode is `manual`. No identity, no rate limit. */
@Controller('__test')
export class TestTicksController {
  constructor(@Inject(PriceService) private readonly prices: PriceService) {}

  @Post('ticks')
  @HttpCode(204)
  async inject(@Req() req: IncomingMessage): Promise<void> {
    // No await between ingestion and the end of the handler: the tick is applied atomically.
    const result = this.prices.ingest(await readJson(req))
    if (result.status === 'invalid') {
      throw new ApiError(422, 'validation_failed', 'Request body is not valid', { issues: result.issues })
    }
    if (result.status === 'stale') {
      throw new ApiError(409, 'stale_tick', 'Tick time is not later than the previous tick of the symbol')
    }
  }
}

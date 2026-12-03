import type { IncomingHttpHeaders } from 'node:http'
import type { Readable } from 'node:stream'

export interface BodySource extends Readable {
  readonly headers: IncomingHttpHeaders
}

/** Reads the request body as UTF-8 text; more than `limit` bytes → ApiError 413 `payload_too_large` (FR-012, R6). */
export async function readBody(_req: BodySource, _limit: number): Promise<string> {
  return ''
}

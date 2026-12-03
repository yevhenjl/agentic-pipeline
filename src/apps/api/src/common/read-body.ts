import type { IncomingHttpHeaders } from 'node:http'
import type { Readable } from 'node:stream'
import { ApiError } from './api-error'

export interface BodySource extends Readable {
  readonly headers: IncomingHttpHeaders
}

function payloadTooLarge(limit: number): ApiError {
  return new ApiError(413, 'payload_too_large', `Request body must be at most ${limit} bytes`)
}

/**
 * Reads the request body as UTF-8 text; more than `limit` bytes → ApiError 413 `payload_too_large` (FR-012, R6).
 * Once the limit is passed the rest of the body is discarded unread into memory, and the connection stays usable for the answer.
 */
export function readBody(req: BodySource, limit: number): Promise<string> {
  const declared = req.headers['content-length']
  if (declared !== undefined && Number(declared) > limit) return Promise.reject(payloadTooLarge(limit))

  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = []
    let total = 0

    const stop = (): void => {
      req.off('data', onData)
      req.off('end', onEnd)
      req.off('error', onError)
      req.off('close', onClose)
    }
    const onData = (chunk: Buffer | string): void => {
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
      total += buffer.length
      if (total > limit) {
        stop()
        req.resume()
        reject(payloadTooLarge(limit))
        return
      }
      chunks.push(buffer)
    }
    const onEnd = (): void => {
      stop()
      resolve(Buffer.concat(chunks).toString('utf8'))
    }
    const onError = (error: Error): void => {
      stop()
      reject(error)
    }
    const onClose = (): void => {
      stop()
      reject(new Error('Request closed before the body was complete'))
    }

    req.on('data', onData)
    req.once('end', onEnd)
    req.once('error', onError)
    req.once('close', onClose)
  })
}

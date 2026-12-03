import { describe, expect, test } from 'bun:test'
import { Readable } from 'node:stream'
import { rejectionOf } from '../../test/support/fakes'
import { readBody, type BodySource } from './read-body'

function source(chunks: readonly string[], headers: Record<string, string> = {}): BodySource {
  return Object.assign(Readable.from(chunks.map((c) => Buffer.from(c)), { objectMode: false }), { headers })
}

describe('readBody', () => {
  test('returns the whole body as text, also when it arrives in several chunks', async () => {
    expect(await readBody(source(['{"a":', '"é"}']), 4096)).toBe('{"a":"é"}')
  })

  test('a body of exactly the limit is accepted', async () => {
    expect(await readBody(source(['x'.repeat(4096)]), 4096)).toHaveLength(4096)
  })

  test('a body of one byte over the limit is refused with 413 payload_too_large', async () => {
    expect(await rejectionOf(readBody(source(['x'.repeat(4097)]), 4096))).toMatchObject({
      status: 413,
      code: 'payload_too_large',
    })
  })

  test('the limit counts bytes, not characters', async () => {
    expect(await rejectionOf(readBody(source(['é'.repeat(2049)]), 4096))).toMatchObject({ status: 413 })
  })

  test('a Content-Length over the limit is refused without reading the body', async () => {
    const req = source(['x'], { 'content-length': '5000' })
    expect(await rejectionOf(readBody(req, 4096))).toMatchObject({ status: 413, code: 'payload_too_large' })
    expect(req.readableFlowing).not.toBe(true)
  })

  test('an empty body is the empty string', async () => {
    expect(await readBody(source([]), 4096)).toBe('')
  })
})

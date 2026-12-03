import { afterEach, describe, expect, test } from 'bun:test'
import net from 'node:net'
import type { NestExpressApplication } from '@nestjs/platform-express'
import { buildApp } from '../src/build-app'
import { boundAddress } from '../src/common/address'
import { MAX_UNSENT_BYTES, exceedsUnsentLimit, unsentBytes } from '../src/common/backpressure'
import { probe, ProbeModule } from './support/probe-module'

let running: NestExpressApplication | null = null
let rawClient: net.Socket | null = null

afterEach(async () => {
  rawClient?.destroy()
  rawClient = null
  await running?.close()
  running = null
})

async function start(): Promise<number> {
  probe.reset()
  const app = await buildApp({}, { extraModules: [ProbeModule], logger: false })
  await app.listen(0, '127.0.0.1')
  running = app
  return boundAddress(app.getHttpServer()).port
}

describe('streamed response under Bun', () => {
  test('the client reads each chunk as it is written, before the response ends', async () => {
    const port = await start()
    const response = await fetch(`http://127.0.0.1:${port}/__probe/stream`)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/event-stream')
    await probe.opened
    const res = probe.res
    if (res === null) throw new Error('stream route did not attach')
    const reader = response.body?.getReader()
    if (reader === undefined) throw new Error('no body')
    const decoder = new TextDecoder()

    res.write('data: one\n\n')
    const first = await reader.read()
    expect(decoder.decode(first.value)).toBe('data: one\n\n')
    expect(first.done).toBe(false)

    res.write('data: two\n\n')
    const second = await reader.read()
    expect(decoder.decode(second.value)).toBe('data: two\n\n')
    expect(second.done).toBe(false)

    res.end()
    const last = await reader.read()
    expect(last.done).toBe(true)
  })
})

describe('unsent byte count (R4)', () => {
  test('writableLength grows while a client does not read, so it can detect a slow reader above 1 MiB', async () => {
    const port = await start()
    // A raw client that sends the request and then never reads.
    await new Promise<void>((resolve) => {
      rawClient = net.connect(port, '127.0.0.1', () => {
        rawClient?.write(`GET /__probe/stream HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n\r\n`)
        rawClient?.pause()
        resolve()
      })
    })
    await probe.opened
    const res = probe.res
    if (res === null) throw new Error('stream route did not attach')

    const chunk = 'x'.repeat(64 * 1024)
    let before = unsentBytes(res)
    expect(before).toBe(0)
    let writes = 0
    while (!exceedsUnsentLimit(res) && writes < 512) {
      res.write(chunk)
      writes += 1
    }
    expect(unsentBytes(res)).toBeGreaterThan(MAX_UNSENT_BYTES)
    expect(exceedsUnsentLimit(res)).toBe(true)
    before = unsentBytes(res)
    res.write(chunk)
    expect(unsentBytes(res)).toBeGreaterThan(before)
    res.destroy()
  })
})

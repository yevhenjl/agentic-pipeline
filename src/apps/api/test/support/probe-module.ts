// Test-only routes: error mapping, body parser state and a streamed response driven by the test.

import { Controller, Get, Module, Post, Req, Res } from '@nestjs/common'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { ApiError } from '../../src/common/api-error'

/** The test holds the open response and decides when to write (no timers, no sleeping). */
export class StreamProbe {
  res: ServerResponse | null = null
  opened: Promise<void> = Promise.resolve()
  private onOpen: () => void = () => undefined

  /** Call before each test: forgets the previous response and waits for the next stream request. */
  reset(): void {
    this.res = null
    this.opened = new Promise<void>((resolve) => {
      this.onOpen = resolve
    })
  }

  attach(res: ServerResponse): void {
    this.res = res
    this.onOpen()
  }
}

export const probe = new StreamProbe()

@Controller('__probe')
export class ProbeController {
  @Get('api-error')
  apiError(): never {
    throw new ApiError(400, 'level_already_crossed', 'Level is already crossed', { issues: [{ path: 'level', message: 'm' }] })
  }

  @Get('boom')
  boom(): never {
    throw new Error('secret internal detail')
  }

  @Post('echo')
  echo(@Req() req: IncomingMessage & { body?: unknown }): { bodyParsed: boolean } {
    return { bodyParsed: req.body !== undefined }
  }

  @Get('stream')
  stream(@Res() res: ServerResponse): void {
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform' })
    res.flushHeaders()
    probe.attach(res)
  }
}

@Module({ controllers: [ProbeController] })
export class ProbeModule {}

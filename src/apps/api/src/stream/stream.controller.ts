import { Controller, Get, Inject, Req, Res, UseGuards } from '@nestjs/common'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { UserStates } from '../alerts/user-states'
import { ApiError } from '../common/api-error'
import { AuthGuard, UserId } from '../common/auth.guard'
import { MAX_STREAMS_PER_USER, StreamHub } from './stream-hub'

/**
 * `GET /alerts/stream` (R7, FR-030 – FR-034). Refusals (401, 429) happen before any stream byte;
 * the response is written by hand through the hub, so the controller never returns a value.
 */
@Controller('alerts')
export class StreamController {
  constructor(
    @Inject(UserStates) private readonly states: UserStates,
    @Inject(StreamHub) private readonly hub: StreamHub,
  ) {}

  @Get('stream')
  @UseGuards(AuthGuard)
  stream(@UserId() userId: string, @Req() req: IncomingMessage, @Res() res: ServerResponse): void {
    if (this.hub.connectionCount(userId) >= MAX_STREAMS_PER_USER) {
      throw new ApiError(429, 'too_many_streams', `At most ${MAX_STREAMS_PER_USER} streams can be open at the same time`)
    }
    const header = req.headers['last-event-id']
    const start = this.states.get(userId).journal.since(typeof header === 'string' ? header : undefined)
    this.hub.open(userId, res, start)
  }
}

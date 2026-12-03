import type { Alert, AlertListResponse } from '@alerts/contracts'
import { Controller, Delete, Get, Inject, Param, Post, Req, Res, UseGuards } from '@nestjs/common'
import type { IncomingMessage } from 'node:http'
import { AuthGuard, UserId } from '../common/auth.guard'
import { RateLimitGuard } from '../common/rate-limit.guard'
import { readBody } from '../common/read-body'
import { AlertsService } from './alerts.service'

interface JsonResponse {
  status(code: number): { json(body: unknown): void }
}

/** Thin HTTP layer: the guards run in order (401 → 429), the rest is the service (R6). */
@Controller('alerts')
export class AlertsController {
  constructor(@Inject(AlertsService) private readonly alerts: AlertsService) {}

  @Post()
  @UseGuards(AuthGuard, RateLimitGuard)
  async create(@UserId() userId: string, @Req() req: IncomingMessage, @Res() res: JsonResponse): Promise<void> {
    const header = req.headers['idempotency-key']
    const response = await this.alerts.create({
      userId,
      idempotencyKey: typeof header === 'string' ? header : undefined,
      readBody: (limit) => readBody(req, limit),
    })
    res.status(response.status).json(response.body)
  }

  @Get()
  @UseGuards(AuthGuard)
  list(@UserId() userId: string): AlertListResponse {
    return this.alerts.list(userId)
  }

  @Delete(':id')
  @UseGuards(AuthGuard, RateLimitGuard)
  cancel(@UserId() userId: string, @Param('id') id: string): Alert {
    return this.alerts.cancel(userId, id)
  }
}

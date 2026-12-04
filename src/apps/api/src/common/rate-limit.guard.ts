import { Inject, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { UserStates } from '../alerts/user-states'
import { ApiError } from './api-error'
import { APP_DEPS, type AppDeps } from './deps'

interface AuthedRequest extends IncomingMessage {
  userId?: string
}

/** Per-user token bucket on writes (FR-018, D12). Must run after `AuthGuard`. */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    @Inject(UserStates) private readonly states: UserStates,
    @Inject(APP_DEPS) private readonly deps: AppDeps,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const http = context.switchToHttp()
    const userId = http.getRequest<AuthedRequest>().userId
    if (userId === undefined) throw new Error('RateLimitGuard used before AuthGuard')

    const result = this.states.get(userId).bucket.take(this.deps.clock.now())
    if (result.ok) return true
    http.getResponse<ServerResponse>().setHeader('Retry-After', String(result.retryAfterSeconds))
    throw new ApiError(429, 'rate_limited', 'Too many requests, try again later')
  }
}

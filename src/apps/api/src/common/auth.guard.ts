import { USER_ID_PATTERN } from '@alerts/contracts'
import { createParamDecorator, Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common'
import type { IncomingMessage } from 'node:http'
import { ApiError } from './api-error'

interface AuthedRequest extends IncomingMessage {
  userId?: string
}

/**
 * The only place that knows about the identity header (FR-004, D3): a valid `X-User-Id` becomes the request's user,
 * anything else is `401 unauthenticated` before any effect. Real authentication would replace only this class.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<AuthedRequest>()
    const header = req.headers['x-user-id']
    if (typeof header !== 'string' || !USER_ID_PATTERN.test(header)) {
      throw new ApiError(401, 'unauthenticated', 'A valid user identity is required')
    }
    req.userId = header
    return true
  }
}

/** The user id the `AuthGuard` accepted. Only usable on routes guarded by it. */
export const UserId = createParamDecorator((_data: unknown, context: ExecutionContext): string => {
  const userId = context.switchToHttp().getRequest<AuthedRequest>().userId
  if (userId === undefined) throw new Error('UserId used on a route without AuthGuard')
  return userId
})

import { Catch, HttpException, Logger, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common'
import { ApiError } from './api-error'

interface JsonResponse {
  status(code: number): { json(body: unknown): void }
}

/** The one place where errors become responses (R6). Internals never reach the client. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('ErrorFilter')

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<JsonResponse>()

    if (exception instanceof ApiError) {
      res.status(exception.status).json({ code: exception.code, detail: exception.detail, ...exception.extra })
      return
    }

    // Framework errors such as an unknown route (404) keep their own status and body.
    if (exception instanceof HttpException) {
      res.status(exception.getStatus()).json(exception.getResponse())
      return
    }

    this.logger.error('Unhandled error', exception instanceof Error ? exception.stack : String(exception))
    res.status(500).json({ code: 'internal', detail: 'Internal error' })
  }
}

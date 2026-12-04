// Stream events (contracts/sse-stream.md) and error bodies (contracts/http-api.md).
// Event objects mirror the wire frame: `type` = `event:` line, `id` = `id:` line, `data` = parsed `data:` line.

import { z } from 'zod'
import { Alert, EventIdSchema, PriceTick } from './schemas'

export const AlertCreatedEvent = z.object({ type: z.literal('alert.created'), id: EventIdSchema, data: Alert })
export const AlertCancelledEvent = z.object({ type: z.literal('alert.cancelled'), id: EventIdSchema, data: Alert })
export const AlertTriggeredEvent = z.object({ type: z.literal('alert.triggered'), id: EventIdSchema, data: Alert })
export const PriceEvent = z.object({ type: z.literal('price'), data: PriceTick })
export const ResyncEvent = z.object({ type: z.literal('resync') })

export const StreamEvent = z.discriminatedUnion('type', [
  AlertCreatedEvent,
  AlertCancelledEvent,
  AlertTriggeredEvent,
  PriceEvent,
  ResyncEvent,
])

export const ValidationIssue = z.object({ path: z.string(), message: z.string() })

/** `422 {"code":"validation_failed","detail","issues":[{"path","message"}]}` (FR-013). */
export const ValidationErrorBody = z.object({
  code: z.literal('validation_failed'),
  detail: z.string(),
  issues: z.array(ValidationIssue),
})

/** Every other error: `{"code","detail"}`. */
export const BusinessErrorBody = z.object({ code: z.string(), detail: z.string() })

export const ErrorBody = z.union([ValidationErrorBody, BusinessErrorBody])

/** Zod issues as the API error body lists them: `path` dot-joined, `""` for the whole body. */
export function toValidationIssues(error: z.ZodError): ValidationIssue[] {
  return error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message }))
}

export type AlertEventType = 'alert.created' | 'alert.cancelled' | 'alert.triggered'
export type StreamEvent = z.infer<typeof StreamEvent>
export type ValidationIssue = z.infer<typeof ValidationIssue>
export type ValidationErrorBody = z.infer<typeof ValidationErrorBody>
export type BusinessErrorBody = z.infer<typeof BusinessErrorBody>
export type ErrorBody = z.infer<typeof ErrorBody>

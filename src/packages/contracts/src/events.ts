import { z } from 'zod'

// Stub: replaced by the real schemas in the next commit.
export const AlertCreatedEvent = z.unknown()
export const AlertCancelledEvent = z.unknown()
export const AlertTriggeredEvent = z.unknown()
export const PriceEvent = z.unknown()
export const ResyncEvent = z.unknown()
export const StreamEvent = z.unknown()
export const ValidationErrorBody = z.unknown()
export const BusinessErrorBody = z.unknown()
export const ErrorBody = z.unknown()

export function toValidationIssues(_error: z.ZodError): { path: string; message: string }[] {
  return []
}

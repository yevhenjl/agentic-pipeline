// Shared Zod schemas (FR-010, R2): validate the API input and the web form; types are derived only.

import { z } from 'zod'
import { parseScaled } from './decimal'
import {
  ALERT_ID_PATTERN,
  ALERT_STATUSES,
  CONDITIONS,
  CONTROL_CHARACTER_PATTERN,
  DECIMAL_PATTERN,
  EVENT_ID_PATTERN,
  IDEMPOTENCY_KEY_PATTERN,
  NOTE_MAX_LENGTH,
  SYMBOLS,
  TIME_PATTERN,
  USER_ID_PATTERN,
} from './formats'

export const SymbolSchema = z.enum(SYMBOLS)
export const ConditionSchema = z.enum(CONDITIONS)
export const AlertStatusSchema = z.enum(ALERT_STATUSES)

/** Level or price: a JSON string (never a number) matching the pattern, with a value > 0. */
export const DecimalSchema = z
  .string()
  .regex(DECIMAL_PATTERN, 'Must be a decimal string with up to 12 integer and 8 fractional digits')
  .refine((value) => !DECIMAL_PATTERN.test(value) || parseScaled(value) > 0n, 'Must be greater than 0')

export const TimeSchema = z.string().regex(TIME_PATTERN, 'Must be a UTC time with milliseconds')
export const UserIdSchema = z.string().regex(USER_ID_PATTERN)
export const AlertIdSchema = z.string().regex(ALERT_ID_PATTERN)
export const IdempotencyKeySchema = z.string().regex(IDEMPOTENCY_KEY_PATTERN)
export const EventIdSchema = z.string().regex(EVENT_ID_PATTERN)

/** Note input: trimmed, at most 140 characters (code points), no control characters. Empty after trim is allowed here. */
const NoteInput = z
  .string()
  .trim()
  .refine((value) => Array.from(value).length <=NOTE_MAX_LENGTH, `Must be at most ${NOTE_MAX_LENGTH} characters`)
  .refine((value) => !CONTROL_CHARACTER_PATTERN.test(value), 'Must not contain control characters')

/** `POST /alerts` body. Unknown fields are stripped; an absent or blank note becomes `null`. */
export const CreateAlertBody = z
  .object({
    symbol: SymbolSchema,
    condition: ConditionSchema,
    level: DecimalSchema,
    note: NoteInput.optional(),
  })
  .transform((body) => ({
    symbol: body.symbol,
    condition: body.condition,
    level: body.level,
    note: body.note === undefined || body.note === '' ? null : body.note,
  }))

/** The `POST /alerts` body as sent over the wire. */
export type CreateAlertPayload = { symbol: string; condition: string; level: string; note?: string }

/**
 * The `POST /alerts` body a client sends (FR-043, D36): the user's input, with `note` trimmed and left out when empty.
 * Never the schema's output: that carries `note: null`, which the same schema rejects on the API side.
 */
export function buildCreateAlertInput(fields: {
  symbol: string
  condition: string
  level: string
  note: string
}): CreateAlertPayload {
  const { symbol, condition, level } = fields
  const note = fields.note.trim()
  return note === '' ? { symbol, condition, level } : { symbol, condition, level, note }
}

export const Alert = z
  .object({
    id: AlertIdSchema,
    symbol: SymbolSchema,
    condition: ConditionSchema,
    level: DecimalSchema,
    note: z.string().nullable(),
    status: AlertStatusSchema,
    createdAt: TimeSchema,
    triggeredAt: TimeSchema.nullable(),
    triggeredPrice: DecimalSchema.nullable(),
    cancelledAt: TimeSchema.nullable(),
  })
  .superRefine((alert, ctx) => {
    const triggered = alert.status === 'triggered'
    if (triggered !== (alert.triggeredAt !== null)) {
      ctx.addIssue({ code: 'custom', path: ['triggeredAt'], message: 'Must be set if and only if triggered' })
    }
    if (triggered !== (alert.triggeredPrice !== null)) {
      ctx.addIssue({ code: 'custom', path: ['triggeredPrice'], message: 'Must be set if and only if triggered' })
    }
    if ((alert.status === 'cancelled') !== (alert.cancelledAt !== null)) {
      ctx.addIssue({ code: 'custom', path: ['cancelledAt'], message: 'Must be set if and only if cancelled' })
    }
  })

export const PriceTick = z.object({
  symbol: SymbolSchema,
  price: DecimalSchema,
  ts: TimeSchema,
})

/** `GET /alerts` response. */
export const AlertListResponse = z.object({
  lastEventId: EventIdSchema,
  alerts: z.array(Alert),
})

export type AlertSymbol =z.infer<typeof SymbolSchema>
export type Condition = z.infer<typeof ConditionSchema>
export type AlertStatus = z.infer<typeof AlertStatusSchema>
/** What a client sends (the form state). */
export type CreateAlertInput = z.input<typeof CreateAlertBody>
/** What the API works with after parsing. */
export type CreateAlertRequest = z.output<typeof CreateAlertBody>
export type Alert = z.infer<typeof Alert>
export type PriceTick = z.infer<typeof PriceTick>
export type AlertListResponse = z.infer<typeof AlertListResponse>

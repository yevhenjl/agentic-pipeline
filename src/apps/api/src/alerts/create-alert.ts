import {
  CreateAlertBody,
  IDEMPOTENCY_KEY_PATTERN,
  formatScaled,
  parseScaled,
  toValidationIssues,
  type CreateAlertRequest,
} from '@alerts/contracts'
import { ApiError } from '../common/api-error'
import type { PriceBook } from '../prices/price-book'
import type { AlertEvent } from '../stream/journal'
import type { UserState } from './user-states'

export const MAX_BODY_BYTES = 4096

export interface CreateAlertCommand {
  readonly userId: string
  /** The raw `Idempotency-Key` header, `undefined` when absent. */
  readonly idempotencyKey: string | undefined
  readonly readBody: (limit: number) => Promise<string>
}

export interface CreateAlertDeps {
  readonly state: UserState
  readonly prices: PriceBook
  readonly log: (message: string) => void
  /** Called with the `alert.created` event right after it is journaled (trigger index and stream hooks). */
  readonly onCreated: (event: AlertEvent) => void
}

export interface CreateAlertResponse {
  readonly status: number
  readonly body: unknown
}

const REJECTION_DETAILS = {
  alert_limit_reached: 'At most 20 alerts can be active at the same time',
  level_already_crossed: 'The level is already crossed at the current price',
} as const

function validationFailed(issues: { path: string; message: string }[]): ApiError {
  return new ApiError(422, 'validation_failed', 'Request body is invalid', { issues })
}

function parseBody(text: string): CreateAlertRequest {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw validationFailed([{ path: '', message: 'Body must be valid JSON' }])
  }
  const parsed = CreateAlertBody.safeParse(json)
  if (!parsed.success) throw validationFailed(toValidationIssues(parsed.error))
  return parsed.data
}

/** The same request after validation, as text: compared when a key is reused (FR-017). */
function fingerprintOf(body: CreateAlertRequest): string {
  return JSON.stringify({
    symbol: body.symbol,
    condition: body.condition,
    level: formatScaled(parseScaled(body.level)),
    note: body.note,
  })
}

/**
 * `POST /alerts` after the guards, in FR-019 order. Errors that are not stored are thrown as `ApiError`.
 * Everything after the body is read runs without a suspension point, so no other request or tick interleaves (FR-021).
 */
export async function createAlert(command: CreateAlertCommand, deps: CreateAlertDeps): Promise<CreateAlertResponse> {
  const key = command.idempotencyKey
  if (key === undefined || !IDEMPOTENCY_KEY_PATTERN.test(key)) {
    throw new ApiError(400, 'idempotency_key_required', 'Idempotency-Key header must match [A-Za-z0-9_-]{8,64}')
  }

  const body = parseBody(await command.readBody(MAX_BODY_BYTES))
  const { book, idempotency, journal } = deps.state

  const fingerprint = fingerprintOf(body)
  const known = idempotency.lookup(key, fingerprint)
  if (known.kind === 'replay') return { status: known.status, body: known.body }
  if (known.kind === 'conflict') {
    throw new ApiError(409, 'idempotency_conflict', 'This Idempotency-Key was used with a different request body')
  }

  const result = book.create(body, deps.prices.last(body.symbol))
  if (result.kind === 'rejected') {
    if (result.code === 'price_unavailable') {
      throw new ApiError(503, 'price_unavailable', `No price for ${body.symbol} yet`)
    }
    const response = { status: 400, body: { code: result.code, detail: REJECTION_DETAILS[result.code] } }
    idempotency.store(key, fingerprint, response.status, response.body)
    return response
  }

  deps.onCreated(journal.append('alert.created', result.alert))
  idempotency.store(key, fingerprint, 201, result.alert)
  deps.log(`alert created user=${command.userId} alert=${result.alert.id} key=${key}`)
  return { status: 201, body: result.alert }
}

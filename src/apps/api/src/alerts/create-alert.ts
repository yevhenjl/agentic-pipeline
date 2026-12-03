import type { PriceBook } from '../prices/price-book'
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
}

export interface CreateAlertResponse {
  readonly status: number
  readonly body: unknown
}

/** `POST /alerts` after the guards, in FR-019 order. Errors that are not stored are thrown as `ApiError`. */
export async function createAlert(_command: CreateAlertCommand, _deps: CreateAlertDeps): Promise<CreateAlertResponse> {
  return { status: 0, body: null }
}

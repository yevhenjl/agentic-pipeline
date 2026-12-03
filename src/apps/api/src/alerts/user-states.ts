import type { Clock } from '../common/clock'
import { TokenBucket } from '../common/token-bucket'
import { Journal } from '../stream/journal'
import { AlertBook } from './alert-book'
import { IdempotencyStore } from './idempotency'

/** Everything the service keeps for one user (data-model.md#UserAlerts). */
export class UserState {
  readonly book: AlertBook
  readonly idempotency = new IdempotencyStore()
  readonly journal: Journal
  readonly bucket = new TokenBucket()

  constructor(clock: Clock, newId: () => string, epoch: string) {
    this.book = new AlertBook(clock, newId)
    this.journal = new Journal(epoch)
  }
}

/** One `UserState` per user id, created on first use. */
export class UserStates {
  private readonly states = new Map<string, UserState>()

  constructor(
    private readonly clock: Clock,
    private readonly newId: () => string,
    readonly epoch: string,
  ) {}

  get(userId: string): UserState {
    let state = this.states.get(userId)
    if (state === undefined) {
      state = new UserState(this.clock, this.newId, this.epoch)
      this.states.set(userId, state)
    }
    return state
  }
}

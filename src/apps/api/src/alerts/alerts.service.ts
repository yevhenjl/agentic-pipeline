import { ALERT_ID_PATTERN, type Alert, type AlertListResponse } from '@alerts/contracts'
import { Inject, Injectable, Logger } from '@nestjs/common'
import { ApiError } from '../common/api-error'
import { TriggerIndex, type TrackedAlert } from '../engine/trigger-index'
import { PriceBook } from '../prices/price-book'
import { StreamHub } from '../stream/stream-hub'
import { createAlert, type CreateAlertCommand, type CreateAlertResponse } from './create-alert'
import { UserStates } from './user-states'

@Injectable()
export class AlertsService {
  private readonly logger = new Logger('Alerts')

  constructor(
    @Inject(UserStates) private readonly states: UserStates,
    @Inject(PriceBook) private readonly prices: PriceBook,
    @Inject(TriggerIndex) private readonly index: TriggerIndex<TrackedAlert>,
    @Inject(StreamHub) private readonly hub: StreamHub,
  ) {}

  create(command: CreateAlertCommand): Promise<CreateAlertResponse> {
    return createAlert(command, {
      state: this.states.get(command.userId),
      prices: this.prices,
      log: (message) => {
        this.logger.log(message)
      },
      onCreated: (event) => {
        this.index.add({ ...event.data, userId: command.userId })
        this.hub.publish(command.userId, event)
      },
    })
  }

  /** The snapshot: the list and its event position are read together, with no suspension point between (FR-022). */
  list(userId: string): AlertListResponse {
    const { book, journal } = this.states.get(userId)
    return { lastEventId: journal.lastEventId(), alerts: book.snapshot() }
  }

  /** Order after the guards (FR-020): id format → domain. Another user's alert is indistinguishable from an unknown one. */
  cancel(userId: string, id: string): Alert {
    if (!ALERT_ID_PATTERN.test(id)) {
      throw new ApiError(422, 'validation_failed', 'Alert id must be a UUID v4', {
        issues: [{ path: 'id', message: 'Must be a UUID v4' }],
      })
    }
    const { book, journal } = this.states.get(userId)
    const result = book.cancel(id)
    if (result.kind === 'not_found') throw new ApiError(404, 'alert_not_found', 'Alert not found')
    if (result.kind === 'not_active') throw new ApiError(409, 'alert_not_active', 'Alert already triggered')
    if (result.kind === 'cancelled') {
      this.index.cancel(id)
      this.hub.publish(userId, journal.append('alert.cancelled', result.alert))
      this.logger.log(`alert cancelled user=${userId} alert=${id}`)
    }
    return result.alert
  }
}

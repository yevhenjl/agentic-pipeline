import { Injectable } from '@nestjs/common'
import type { AlertEvent } from './journal'

/** Stub: replaced by the real hub. */
@Injectable()
export class StreamHub {
  publish(_userId: string, _event: AlertEvent): void {
    // not implemented yet
  }

  connectionCount(_userId: string): number {
    return 0
  }
}

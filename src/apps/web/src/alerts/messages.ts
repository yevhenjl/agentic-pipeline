export const GENERIC_ERROR = 'Could not reach the server, try again'

/** The plan's message map: one line for the form and the cancel toast, chosen by the error `code`. */
export function messageForError(code: string | null, retryAfterSeconds: number | null): string {
  switch (code) {
    case 'level_already_crossed':
      return 'Level is already crossed at the current price'
    case 'alert_limit_reached':
      return 'You already have 20 active alerts'
    case 'price_unavailable':
      return 'No price for this symbol yet'
    case 'rate_limited':
      return `Too many requests, try again in ${String(Math.max(1, retryAfterSeconds ?? 1))} s`
    case 'alert_not_active':
      return 'Alert already triggered'
    case 'alert_not_found':
      return 'Alert not found'
    default:
      return GENERIC_ERROR
  }
}

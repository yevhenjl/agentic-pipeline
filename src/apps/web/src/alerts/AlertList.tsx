import type { Alert } from '@alerts/contracts'
import { formatTime } from './format'

type Props = {
  alerts: readonly Alert[]
  now: number
  zone: string | undefined
  /** Not `live` (FR-041): the list stays visible but dimmed. */
  stale?: boolean
  onCancel: (id: string) => void
}

const COLUMNS = ['Symbol', 'Condition', 'Level', 'Note', 'Status', 'Created', 'Triggered price', 'Triggered at']

/**
 * The alert table (FR-045). On a narrow window globals.css stacks each row into a card, labelling every cell with its
 * `data-label`, so nothing scrolls sideways. Every user-provided string is a React text child, never markup (FR-047).
 */
export function AlertList({ alerts, now, zone, stale = false, onCancel }: Props) {
  return (
    <>
      <table aria-label="Alerts" data-stale={stale ? 'true' : undefined} style={stale ? { opacity: 0.5 } : undefined}>
        <thead>
          <tr>
            {COLUMNS.map((name) => (
              <th key={name} scope="col">
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {alerts.map((alert) => (
            <tr key={alert.id} data-alert-id={alert.id}>
              <td data-label="Symbol">{alert.symbol}</td>
              <td data-label="Condition">{alert.condition === 'crossing_up' ? '↑' : '↓'}</td>
              <td data-label="Level">{alert.level}</td>
              <td data-label="Note">{alert.note}</td>
              <td data-label="Status">
                {alert.status}
                {alert.status === 'active' ? (
                  <>
                    {' '}
                    <button
                      type="button"
                      onClick={() => {
                        onCancel(alert.id)
                      }}
                    >
                      Cancel
                    </button>
                  </>
                ) : null}
              </td>
              <td data-label="Created">{formatTime(alert.createdAt, now, zone)}</td>
              <td data-label="Triggered price">{alert.triggeredPrice}</td>
              <td data-label="Triggered at">
                {alert.triggeredAt !== null ? formatTime(alert.triggeredAt, now, zone) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {alerts.length === 0 ? <p>No alerts yet</p> : null}
    </>
  )
}

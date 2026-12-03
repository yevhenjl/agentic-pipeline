import type { Alert } from '@alerts/contracts'
import { formatTime } from './format'

type Props = {
  alerts: readonly Alert[]
  now: number
  zone: string | undefined
  onCancel: (id: string) => void
}

const COLUMNS = ['Symbol', 'Condition', 'Level', 'Note', 'Status', 'Created', 'Triggered price', 'Triggered at']

/** The alert table (FR-045). Every user-provided string is a React text child, never markup (FR-047). */
export function AlertList({ alerts, now, zone, onCancel }: Props) {
  return (
    <>
      <table aria-label="Alerts">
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
              <td>{alert.symbol}</td>
              <td>{alert.condition === 'crossing_up' ? '↑' : '↓'}</td>
              <td>{alert.level}</td>
              <td>{alert.note}</td>
              <td>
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
              <td>{formatTime(alert.createdAt, now, zone)}</td>
              <td>{alert.triggeredPrice}</td>
              <td>{alert.triggeredAt !== null ? formatTime(alert.triggeredAt, now, zone) : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {alerts.length === 0 ? <p>No alerts yet</p> : null}
    </>
  )
}

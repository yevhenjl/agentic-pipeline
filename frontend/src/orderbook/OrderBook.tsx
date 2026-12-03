import { GROUPING_STEPS, type ProjectedRow } from './projection'
import { useOrderBook, type OrderBookView, type UseOrderBookOptions } from './useOrderBook'
import './OrderBook.css'

interface SideTableProps {
  label: 'Asks' | 'Bids'
  rows: readonly ProjectedRow[]
  className: string
  placeholder: string
}

function SideTable({ label, rows, className, placeholder }: SideTableProps) {
  return (
    <table aria-label={label} className={`ob-table ${className}`}>
      <thead>
        <tr>
          <th scope="col">Price</th>
          <th scope="col">Size</th>
          <th scope="col">Total</th>
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 ? (
          <tr>
            <td colSpan={3} className="ob-placeholder">
              {placeholder}
            </td>
          </tr>
        ) : (
          rows.map((row) => (
            <tr key={row.key} style={{ backgroundSize: `${row.barPercent}% 100%` }}>
              <td>{row.price}</td>
              <td>{row.size}</td>
              <td>{row.total}</td>
            </tr>
          ))
        )}
      </tbody>
    </table>
  )
}

export interface OrderBookPanelProps {
  view: OrderBookView
  onStepChange: (step: bigint) => void
}

/** Presentational order book: tables, grouping select, spread/mid row and status badge. */
export function OrderBookPanel({ view, onStepChange }: OrderBookPanelProps) {
  const selected = GROUPING_STEPS.find((step) => step.value === view.step)
  const spread =
    view.spread === null || view.spreadPercent === null ? '—' : `${view.spread} (${view.spreadPercent}%)`
  return (
    <section aria-label="Order book" className={view.status === 'live' ? 'ob' : 'ob ob-stale'}>
      <div className="ob-toolbar">
        <span role="status" className={`ob-status ob-status-${view.status}`}>
          {view.status}
        </span>
        <label>
          Grouping{' '}
          <select
            value={selected?.label}
            onChange={(event) => {
              const next = GROUPING_STEPS.find((step) => step.label === event.target.value)
              if (next !== undefined) {
                onStepChange(next.value)
              }
            }}
          >
            {GROUPING_STEPS.map((step) => (
              <option key={step.label} value={step.label}>
                {step.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <SideTable label="Asks" rows={view.asks} className="ob-asks" placeholder="No asks" />
      <div className="ob-mid">
        <span>Spread {spread}</span>
        <span>Mid {view.mid ?? '—'}</span>
      </div>
      <SideTable label="Bids" rows={view.bids} className="ob-bids" placeholder="No bids" />
    </section>
  )
}

/** Order book connected to a feed through `useOrderBook`. */
export function OrderBook(options: UseOrderBookOptions) {
  const { view, setStep } = useOrderBook(options)
  return <OrderBookPanel view={view} onStepChange={setStep} />
}

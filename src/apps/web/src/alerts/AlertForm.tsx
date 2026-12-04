import { CONDITIONS, CreateAlertBody, buildCreateAlertInput, SYMBOLS, SymbolSchema } from '@alerts/contracts'
import type { Alert, AlertSymbol, Condition } from '@alerts/contracts'
import { useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { postAlert } from './client'
import type { Fetcher, Issue } from './client'
import { createIdempotencyKeyPolicy, newIdempotencyKey } from './idempotency-key'
import type { FillRandom } from './idempotency-key'
import { messageForError } from './messages'

type Field = 'symbol' | 'condition' | 'level' | 'note'
type FieldErrors = Partial<Record<Field, string>>

function isField(name: string): name is Field {
  return name === 'symbol' || name === 'condition' || name === 'level' || name === 'note'
}

const CONDITION_LABELS: Record<Condition, string> = {
  crossing_up: '↑ crossing up',
  crossing_down: '↓ crossing down',
}

type Props = {
  fetch: Fetcher
  fill: FillRandom
  /** Latest price per symbol as the server sent it (FR-042). */
  prices: Readonly<Record<string, string>>
  onCreated: (alert: Alert) => void
}

/** Splits issues into per-field messages and the ones that belong to no field (path `""` or unknown). */
function sortIssues(issues: readonly Issue[]): { fieldErrors: FieldErrors; other: string | null } {
  const fieldErrors: FieldErrors = {}
  let other: string | null = null
  for (const issue of issues) {
    const head = issue.path.split('.')[0] ?? ''
    if (isField(head)) {
      fieldErrors[head] ??= issue.message
    } else {
      other ??= issue.message
    }
  }
  return { fieldErrors, other }
}

export function AlertForm({ fetch, fill, prices, onCreated }: Props) {
  const ids = useId()
  const [symbol, setSymbol] = useState<AlertSymbol>('BTCUSDT')
  const [condition, setCondition] = useState<Condition>('crossing_up')
  const [level, setLevel] = useState('')
  const [note, setNote] = useState('')
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [inFlight, setInFlight] = useState(false)
  const inFlightRef = useRef(false)
  const [policy] = useState(() => createIdempotencyKeyPolicy(() => newIdempotencyKey(fill)))

  const errorId = (field: Field) => `${ids}-${field}-error`
  const describedBy = (field: Field) => (fieldErrors[field] !== undefined ? errorId(field) : undefined)
  const fieldError = (field: Field) =>
    fieldErrors[field] !== undefined ? <p id={errorId(field)}>{fieldErrors[field]}</p> : null

  async function submit(): Promise<void> {
    if (inFlightRef.current) return
    // The body sent is the user's input; the parse only validates it (the schema's output carries `note: null`).
    const input = buildCreateAlertInput({ symbol, condition, level, note })
    const parsed = CreateAlertBody.safeParse(input)
    if (!parsed.success) {
      const sorted = sortIssues(
        parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
      )
      setFieldErrors(sorted.fieldErrors)
      setFormError(sorted.other)
      return
    }
    setFieldErrors({})
    setFormError(null)
    inFlightRef.current = true
    setInFlight(true)
    const outcome = await postAlert(fetch, input, policy.current())
    inFlightRef.current = false
    setInFlight(false)
    if (outcome.ok) {
      policy.afterRequest(201)
      onCreated(outcome.alert)
      setLevel('')
      setNote('')
      return
    }
    const { failure } = outcome
    policy.afterRequest(failure.status)
    if (failure.status === 422) {
      const sorted = sortIssues(failure.issues)
      setFieldErrors(sorted.fieldErrors)
      setFormError(sorted.other ?? (Object.keys(sorted.fieldErrors).length === 0 ? messageForError(null, null) : null))
      return
    }
    setFormError(messageForError(failure.code, failure.retryAfterSeconds))
  }

  function changed<T>(set: (value: T) => void) {
    return (value: T) => {
      policy.fieldChanged()
      set(value)
    }
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    void submit()
  }

  return (
    <form aria-label="New alert" onSubmit={onSubmit} noValidate>
      {formError !== null ? <p role="alert">{formError}</p> : null}

      <label htmlFor={`${ids}-symbol`}>Symbol</label>
      <select
        id={`${ids}-symbol`}
        value={symbol}
        aria-invalid={fieldErrors.symbol !== undefined}
        aria-describedby={describedBy('symbol')}
        onChange={(event) => {
          const next = SymbolSchema.safeParse(event.target.value)
          if (next.success) changed(setSymbol)(next.data)
        }}
      >
        {SYMBOLS.map((value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </select>
      {fieldError('symbol')}
      <output aria-label="Current price">{prices[symbol] ?? '—'}</output>

      <div role="radiogroup" aria-label="Condition" aria-describedby={describedBy('condition')}>
        {CONDITIONS.map((value) => (
          <label key={value}>
            <input
              type="radio"
              name={`${ids}-condition`}
              value={value}
              checked={condition === value}
              onChange={() => {
                changed(setCondition)(value)
              }}
            />
            {CONDITION_LABELS[value]}
          </label>
        ))}
      </div>
      {fieldError('condition')}

      <label htmlFor={`${ids}-level`}>Level</label>
      <input
        id={`${ids}-level`}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={level}
        aria-invalid={fieldErrors.level !== undefined}
        aria-describedby={describedBy('level')}
        onChange={(event) => {
          changed(setLevel)(event.target.value)
        }}
      />
      {fieldError('level')}

      <label htmlFor={`${ids}-note`}>Note</label>
      <input
        id={`${ids}-note`}
        type="text"
        autoComplete="off"
        value={note}
        aria-invalid={fieldErrors.note !== undefined}
        aria-describedby={describedBy('note')}
        onChange={(event) => {
          changed(setNote)(event.target.value)
        }}
      />
      {fieldError('note')}

      <button type="submit" disabled={inFlight}>
        Create alert
      </button>
    </form>
  )
}

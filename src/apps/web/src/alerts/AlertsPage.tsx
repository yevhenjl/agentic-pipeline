'use client'

import type { AlertListResponse } from '@alerts/contracts'
import { useMemo, useSyncExternalStore } from 'react'
import { AlertForm } from './AlertForm'
import { AlertList } from './AlertList'
import { deleteAlert } from './client'
import { ConnectionIndicator } from './ConnectionIndicator'
import type { FillRandom } from './idempotency-key'
import { messageForError } from './messages'
import type { Logger } from './stream-events'
import type { Timers } from './timers'
import { Toasts } from './ToastList'
import { createFetchTransport } from './transport'
import type { Transport } from './transport'
import { useAlertsSync } from './use-alerts-sync'
import { useToasts } from './use-toasts'

export type { Timers }

/** Everything the page takes from the outside, so tests can replace it (R10). */
export type PageDeps = {
  fetch: (input: string, init: RequestInit) => Promise<Response>
  fill: FillRandom
  clock: () => number
  timers: Timers
  /** The list request and the event stream of the live sync. */
  transport: Transport
  random: () => number
  logger: Logger
  /** IANA zone for times; the browser's zone when omitted. */
  zone?: string
}

export type AlertsPageProps = {
  /** The server-rendered snapshot, or `null` when the server could not load it (FR-037). */
  initial: AlertListResponse | null
  uid: string
  deps?: Partial<PageDeps>
}

const DEFAULT_DEPS: PageDeps = {
  fetch: (input, init) => fetch(input, init),
  fill: (bytes) => crypto.getRandomValues(bytes),
  clock: () => Date.now(),
  transport: createFetchTransport((input, init) => fetch(input, init)),
  random: () => Math.random(),
  logger: {
    warn: (message, detail) => {
      console.warn(message, detail)
    },
  },
  // Called only from effects, i.e. in the browser.
  timers: {
    setTimeout: (callback, ms) => window.setTimeout(callback, ms),
    clearTimeout: (handle) => {
      window.clearTimeout(handle)
    },
  },
}

const subscribeNever = () => () => undefined
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone
const serverZone = () => 'UTC'

/** The alerts page: list, create form, cancel, toasts and the live sync (FR-038 – FR-042). */
export function AlertsPage({ initial, uid, deps: overrides }: AlertsPageProps) {
  const deps = useMemo(() => ({ ...DEFAULT_DEPS, ...overrides }), [overrides])
  const toasts = useToasts(deps)
  const syncDeps = useMemo(
    () => ({
      transport: deps.transport,
      timers: deps.timers,
      random: deps.random,
      clock: deps.clock,
      logger: deps.logger,
      onToast: toasts.push,
    }),
    [deps, toasts.push],
  )
  const { view, applyLocal } = useAlertsSync({ initial, deps: syncDeps })

  // Times are shown in the browser's zone. The first render (server and hydration) uses UTC so both agree.
  const clientZone = useSyncExternalStore(subscribeNever, browserZone, serverZone)
  const zone = deps.zone ?? clientZone

  async function cancel(id: string): Promise<void> {
    const outcome = await deleteAlert(deps.fetch, id)
    if (outcome.ok) {
      applyLocal({ type: 'cancelled', alert: outcome.alert })
    } else {
      toasts.push(messageForError(outcome.failure.code, outcome.failure.retryAfterSeconds))
    }
  }

  return (
    <main>
      <h1>Price alerts</h1>
      <p>Signed in as {uid}</p>
      <ConnectionIndicator state={view.connection} />
      {view.banner ? <p role="alert">Could not load alerts</p> : null}
      <Toasts visible={toasts.visible} hidden={toasts.hidden} />
      <AlertForm
        fetch={deps.fetch}
        fill={deps.fill}
        prices={view.prices}
        onCreated={(alert) => {
          applyLocal({ type: 'created', alert })
        }}
      />
      <AlertList
        alerts={view.alerts}
        stale={view.connection !== 'live'}
        now={deps.clock()}
        zone={zone}
        onCancel={(id) => {
          void cancel(id)
        }}
      />
    </main>
  )
}

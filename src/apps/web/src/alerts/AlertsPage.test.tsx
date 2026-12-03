import type { Alert, AlertListResponse } from '@alerts/contracts'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, test, vi } from 'vitest'
import RootLayout from '../../app/layout'
import { AlertsPage } from './AlertsPage'
import type { PageDeps, Timers } from './AlertsPage'
import type { Transport } from './transport'

const NOW = Date.parse('2026-12-03T12:00:00.000Z')

function alert(n: number, overrides: Partial<Alert> = {}): Alert {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    symbol: 'BTCUSDT',
    condition: 'crossing_up',
    level: '100000.5',
    note: null,
    status: 'active',
    createdAt: '2026-12-03T10:00:00.000Z',
    triggeredAt: null,
    triggeredPrice: null,
    cancelledAt: null,
    ...overrides,
  }
}

function snapshot(...alerts: Alert[]): AlertListResponse {
  return { lastEventId: 'k3j9x0aa-7', alerts }
}

// A factory per call: a Response body can be read only once.
type Reply = () => Promise<Response>

function reply(status: number, body: unknown, headers: Record<string, string> = {}): Reply {
  return () =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json', ...headers },
      }),
    )
}

function networkError(): Reply {
  return () => Promise.reject(new TypeError('fetch failed'))
}

function deferred(): { reply: Reply; resolve: (response: Response) => void } {
  let resolve: (response: Response) => void = () => undefined
  const promise = new Promise<Response>((r) => {
    resolve = r
  })
  return { reply: () => promise, resolve }
}

type Call = { url: string; init: RequestInit }

function fakeFetch(...replies: Reply[]) {
  const calls: Call[] = []
  const queue = [...replies]
  const fetch = (url: string, init: RequestInit): Promise<Response> => {
    calls.push({ url, init })
    const next = queue.shift()
    return next === undefined ? Promise.reject(new Error('unexpected request')) : next()
  }
  return { calls, fetch, enqueue: (...more: Reply[]) => queue.push(...more) }
}

function header(call: Call | undefined, name: string): string | null {
  return new Headers(call?.init.headers).get(name)
}

function bodyOf(call: Call | undefined): unknown {
  const body = call?.init.body
  return JSON.parse(typeof body === 'string' ? body : '')
}

/** Deterministic randomness: every key differs, each is valid 32 lowercase hex. */
function counterFill() {
  let n = 0
  return (bytes: Uint8Array): Uint8Array => {
    n += 1
    bytes.fill(0)
    bytes[15] = n
    return bytes
  }
}
function expectDifferentKeys(keys: (string | null)[]) {
  expect(keys[0]).toMatch(/^[0-9a-f]{32}$/)
  expect(keys[1]).toMatch(/^[0-9a-f]{32}$/)
  expect(keys[1]).not.toBe(keys[0])
}

type FakeTimers = Timers & { pending(): number; clock: { now: number }; advance(ms: number): void }

function fakeTimers(): FakeTimers {
  const clock = { now: NOW }
  const pending = new Map<number, { callback: () => void; at: number }>()
  let next = 1
  return {
    clock,
    pending: () => pending.size,
    setTimeout(callback, ms) {
      const handle = next++
      pending.set(handle, { callback, at: clock.now + ms })
      return handle
    },
    clearTimeout(handle) {
      pending.delete(handle)
    },
    advance(ms) {
      clock.now += ms
      act(() => {
        for (const [handle, timer] of [...pending]) {
          if (timer.at <= clock.now) {
            pending.delete(handle)
            timer.callback()
          }
        }
      })
    },
  }
}

/** A live sync that never connects: these tests are about the list, the form and the toasts (live sync: AlertsPage.live.test.tsx). */
const idleTransport: Transport = {
  fetchSnapshot: () => new Promise(() => undefined),
  openStream: () => new Promise(() => undefined),
}

function setup(initial: AlertListResponse | null, ...replies: Reply[]) {
  const http = fakeFetch(...replies)
  const timers = fakeTimers()
  const deps: Partial<PageDeps> = {
    transport: idleTransport,
    fetch: http.fetch,
    fill: counterFill(),
    clock: () => timers.clock.now,
    timers,
    zone: 'UTC',
  }
  const view = render(<AlertsPage initial={initial} uid="alice" deps={deps} />)
  return { ...view, http, timers, user: userEvent.setup() }
}

const levelBox = () => screen.getByRole('textbox', { name: 'Level' })
const noteBox = () => screen.getByRole('textbox', { name: 'Note' })
const createButton = () => screen.getByRole('button', { name: 'Create alert' })
const table = () => screen.getByRole('table', { name: 'Alerts' })
const row = (a: Alert) => {
  const found = table().querySelector<HTMLElement>(`[data-alert-id="${a.id}"]`)
  if (found === null) throw new Error(`no row for ${a.id}`)
  return found
}
const dataRows = () => table().querySelectorAll('tbody tr')

describe('AlertsPage: SSR snapshot and banner (FR-037, D30)', () => {
  test('renders the Price alerts heading inside a main landmark', () => {
    setup(snapshot())
    expect(screen.getByRole('main')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Price alerts', level: 1 })).toBeInTheDocument()
  })

  test('the list from the snapshot is in the first render, newest first, with no banner', () => {
    const { container } = setup(snapshot(alert(2), alert(1)))
    const html = renderToStaticMarkup(
      <AlertsPage initial={snapshot(alert(2), alert(1))} uid="alice" deps={{ zone: 'UTC', transport: idleTransport }} />,
    )
    expect(html).toContain(alert(1).id)
    expect(html.indexOf(alert(2).id)).toBeLessThan(html.indexOf(alert(1).id))
    expect(container.querySelectorAll('[data-alert-id]')).toHaveLength(2)
    expect(screen.queryByText('Could not load alerts')).not.toBeInTheDocument()
    expect(screen.getByRole('status', { name: 'Connection' })).toHaveTextContent(/^connecting$/)
  })

  test('without a snapshot: banner, empty list and indicator reconnecting', () => {
    setup(null)
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load alerts')
    expect(screen.getByRole('status', { name: 'Connection' })).toHaveTextContent(/^reconnecting$/)
    expect(screen.getByText('No alerts yet')).toBeInTheDocument()
    expect(dataRows()).toHaveLength(0)
  })

  test('the signed-in user id is shown as text', () => {
    setup(snapshot())
    expect(screen.getByText(/alice/)).toBeInTheDocument()
  })
})

describe('AlertList (FR-045, D37)', () => {
  test('columns in the contract order', () => {
    setup(snapshot(alert(1)))
    const headers = within(table())
      .getAllByRole('columnheader')
      .map((cell) => cell.textContent)
    expect(headers).toEqual([
      'Symbol',
      'Condition',
      'Level',
      'Note',
      'Status',
      'Created',
      'Triggered price',
      'Triggered at',
    ])
  })

  test('an active row: symbol, ↑, level exactly as sent, note, status, created time, Cancel', () => {
    const a = alert(1, { note: 'take profit' })
    setup(snapshot(a))
    const cells = within(row(a))
      .getAllByRole('cell')
      .map((cell) => cell.textContent)
    // The Cancel button sits in the status cell.
    expect(cells.slice(0, 4)).toEqual(['BTCUSDT', '↑', '100000.5', 'take profit'])
    expect(cells[4]).toMatch(/^active\s*Cancel$/)
    expect(cells.slice(5)).toEqual(['10:00:00', '', ''])
    expect(within(row(a)).getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
  })

  test('a crossing_down alert shows ↓', () => {
    const a = alert(1, { condition: 'crossing_down' })
    setup(snapshot(a))
    expect(within(row(a)).getAllByRole('cell')[1]).toHaveTextContent('↓')
  })

  test('a triggered row shows the triggered price and time (with the date when not today) and no Cancel', () => {
    const a = alert(1, {
      status: 'triggered',
      triggeredAt: '2026-12-02T09:00:00.000Z',
      triggeredPrice: '100000.12',
    })
    setup(snapshot(a))
    const cells = within(row(a))
      .getAllByRole('cell')
      .map((cell) => cell.textContent)
    expect(cells.slice(4)).toEqual(['triggered', '10:00:00', '100000.12', '2026-12-02 09:00:00'])
    expect(within(row(a)).queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
  })

  test('a cancelled row has no Cancel button', () => {
    const a = alert(1, { status: 'cancelled', cancelledAt: '2026-12-03T10:30:00.000Z' })
    setup(snapshot(a))
    expect(within(row(a)).queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
    expect(within(row(a)).getAllByRole('cell')[4]).toHaveTextContent('cancelled')
  })

  test('rows follow the server order and carry their alert id', () => {
    const list = [alert(3), alert(1), alert(2)]
    setup(snapshot(...list))
    const ids = Array.from(dataRows(), (r) => r.getAttribute('data-alert-id'))
    expect(ids).toEqual(list.map((a) => a.id))
  })

  test('an empty list says "No alerts yet"', () => {
    setup(snapshot())
    expect(screen.getByText('No alerts yet')).toBeInTheDocument()
  })

  test('a non-empty list does not say "No alerts yet"', () => {
    setup(snapshot(alert(1)))
    expect(screen.queryByText('No alerts yet')).not.toBeInTheDocument()
  })
})

describe('AlertForm: validation (FR-043, D36)', () => {
  test('the form has the contract controls', () => {
    setup(snapshot())
    const form = screen.getByRole('form', { name: 'New alert' })
    expect(within(form).getByRole('combobox', { name: 'Symbol' })).toHaveValue('BTCUSDT')
    const group = within(form).getByRole('radiogroup', { name: 'Condition' })
    expect(within(group).getByRole('radio', { name: '↑ crossing up' })).toBeChecked()
    expect(within(group).getByRole('radio', { name: '↓ crossing down' })).not.toBeChecked()
    expect(levelBox()).toBeInTheDocument()
    expect(noteBox()).toBeInTheDocument()
    expect(createButton()).toBeEnabled()
  })

  test('an empty level shows a field error linked to the field, and sends no request', async () => {
    const { user, http } = setup(snapshot())
    await user.click(createButton())
    expect(levelBox()).toBeInvalid()
    expect(levelBox().getAttribute('aria-describedby')).toBeTruthy()
    expect(levelBox()).toHaveAccessibleDescription(/decimal/i)
    expect(http.calls).toHaveLength(0)
  })

  test.each(['abc', '1e5', '0', '-5', '1,5', '1.123456789', '0100'])(
    'a malformed level %j shows the field error and sends no request',
    async (level) => {
      const { user, http } = setup(snapshot())
      await user.type(levelBox(), level)
      await user.click(createButton())
      expect(levelBox()).toBeInvalid()
      expect(http.calls).toHaveLength(0)
    },
  )

  test('a note over 140 characters shows a field error on the note, not on the level', async () => {
    const { user, http } = setup(snapshot())
    await user.type(levelBox(), '100000')
    await user.click(noteBox())
    await user.paste('x'.repeat(141))
    await user.click(createButton())
    expect(noteBox()).toBeInvalid()
    expect(noteBox()).toHaveAccessibleDescription(/140/)
    expect(levelBox()).toBeValid()
    expect(http.calls).toHaveLength(0)
  })

  test('there is no client-side check of the level side', async () => {
    const { user, http } = setup(snapshot(), reply(400, { code: 'level_already_crossed', detail: 'x' }))
    // A crossing_up level far below the current price: only the server may reject it.
    await user.type(levelBox(), '1')
    await user.click(createButton())
    expect(http.calls).toHaveLength(1)
  })

  test('a field error disappears with the next valid submit', async () => {
    const { user } = setup(snapshot(), reply(201, alert(9)))
    await user.click(createButton())
    expect(levelBox()).toBeInvalid()
    await user.type(levelBox(), '100000')
    await user.click(createButton())
    await waitFor(() => {
      expect(levelBox()).toBeValid()
    })
  })
})

describe('AlertForm: submit (FR-043, FR-044)', () => {
  test('POST /api/alerts with the normalised body, JSON content type and a 32-hex Idempotency-Key', async () => {
    const created = alert(9, { note: 'tp' })
    const { user, http } = setup(snapshot(), reply(201, created))
    await user.selectOptions(screen.getByRole('combobox', { name: 'Symbol' }), 'ETHUSDT')
    await user.click(screen.getByRole('radio', { name: '↓ crossing down' }))
    await user.type(levelBox(), '3500.50')
    await user.type(noteBox(), '  tp ')
    await user.click(createButton())
    await waitFor(() => {
      expect(http.calls).toHaveLength(1)
    })
    const call = http.calls[0]
    expect(call?.url).toBe('/api/alerts')
    expect(call?.init.method).toBe('POST')
    expect(header(call, 'content-type')).toMatch(/^application\/json/)
    expect(header(call, 'idempotency-key')).toMatch(/^[0-9a-f]{32}$/)
    expect(bodyOf(call)).toEqual({ symbol: 'ETHUSDT', condition: 'crossing_down', level: '3500.50', note: 'tp' })
  })

  test.each(['', '   '])('an empty note (%j) leaves the note key out of the body, never null', async (typed) => {
    const { user, http } = setup(snapshot(), reply(201, alert(9)))
    await user.type(levelBox(), '100000')
    if (typed !== '') await user.type(noteBox(), typed)
    await user.click(createButton())
    await waitFor(() => {
      expect(http.calls).toHaveLength(1)
    })
    const body = bodyOf(http.calls[0])
    expect(body).toEqual({ symbol: 'BTCUSDT', condition: 'crossing_up', level: '100000' })
    expect(Object.keys(body as object)).not.toContain('note')
  })

  test('the submit button is disabled while the request is in flight', async () => {
    const pending = deferred()
    const { user } = setup(snapshot(), pending.reply)
    await user.type(levelBox(), '100000')
    await user.click(createButton())
    expect(createButton()).toBeDisabled()
    await act(async () => {
      pending.resolve(new Response(JSON.stringify(alert(9)), { status: 201 }))
      await Promise.resolve()
    })
    await waitFor(() => {
      expect(createButton()).toBeEnabled()
    })
  })

  test('201: the form is cleared and the returned alert is added at the top, once', async () => {
    const created = alert(9, { note: 'tp', createdAt: '2026-12-03T11:00:00.000Z' })
    const { user } = setup(snapshot(alert(1)), reply(201, created))
    await user.type(levelBox(), '100000.5')
    await user.type(noteBox(), 'tp')
    await user.click(createButton())
    await waitFor(() => {
      expect(dataRows()).toHaveLength(2)
    })
    expect(levelBox()).toHaveValue('')
    expect(noteBox()).toHaveValue('')
    expect(Array.from(dataRows(), (r) => r.getAttribute('data-alert-id'))).toEqual([created.id, alert(1).id])
  })

  test('a 201 for an alert already in the list does not add it twice', async () => {
    const { user } = setup(snapshot(alert(9)), reply(201, alert(9)))
    await user.type(levelBox(), '100000.5')
    await user.click(createButton())
    await waitFor(() => {
      expect(levelBox()).toHaveValue('')
    })
    expect(dataRows()).toHaveLength(1)
  })

  test('server 422 issues are mapped to the matching fields by path', async () => {
    const issues = [
      { path: 'level', message: 'Level is bad' },
      { path: 'note', message: 'Note is bad' },
    ]
    const { user } = setup(snapshot(), reply(422, { code: 'validation_failed', detail: 'x', issues }))
    await user.type(levelBox(), '100000')
    await user.click(createButton())
    await waitFor(() => {
      expect(levelBox()).toHaveAccessibleDescription('Level is bad')
    })
    expect(noteBox()).toHaveAccessibleDescription('Note is bad')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  test('a 422 issue for the whole body (path "") is the one error line', async () => {
    const issues = [{ path: '', message: 'Body is bad' }]
    const { user } = setup(snapshot(), reply(422, { code: 'validation_failed', detail: 'x', issues }))
    await user.type(levelBox(), '100000')
    await user.click(createButton())
    const line = await screen.findByRole('alert')
    expect(line).toHaveTextContent('Body is bad')
    expect(screen.getByRole('form', { name: 'New alert' })).toContainElement(line)
  })

  test.each([
    [400, { code: 'level_already_crossed', detail: 'x' }, {}, 'Level is already crossed at the current price'],
    [400, { code: 'alert_limit_reached', detail: 'x' }, {}, 'You already have 20 active alerts'],
    [503, { code: 'price_unavailable', detail: 'x' }, {}, 'No price for this symbol yet'],
    [429, { code: 'rate_limited', detail: 'x' }, { 'retry-after': '4' }, 'Too many requests, try again in 4 s'],
    [409, { code: 'idempotency_conflict', detail: 'x' }, {}, 'Could not reach the server, try again'],
    [502, { code: 'upstream_unavailable', detail: 'x' }, {}, 'Could not reach the server, try again'],
    [504, { code: 'upstream_timeout', detail: 'x' }, {}, 'Could not reach the server, try again'],
    [500, { code: 'internal', detail: 'x' }, {}, 'Could not reach the server, try again'],
  ])('status %i %j is one line above the form: %s', async (status, body, headers, message) => {
    const { user } = setup(snapshot(), reply(status, body, headers))
    await user.type(levelBox(), '100000')
    await user.click(createButton())
    const line = await screen.findByRole('alert')
    expect(line).toHaveTextContent(message)
    expect(screen.getByRole('form', { name: 'New alert' })).toContainElement(line)
  })

  test('a network error is the generic line', async () => {
    const { user } = setup(snapshot(), networkError())
    await user.type(levelBox(), '100000')
    await user.click(createButton())
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach the server, try again')
  })

  test('a malformed 201 body is not added to the list and shows the generic line', async () => {
    const { user } = setup(snapshot(), reply(201, { id: 'x' }))
    await user.type(levelBox(), '100000')
    await user.click(createButton())
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach the server, try again')
    expect(dataRows()).toHaveLength(0)
  })

  test('the error line is cleared by the next submit', async () => {
    const { user } = setup(snapshot(), reply(500, { code: 'internal', detail: 'x' }), reply(201, alert(9)))
    await user.type(levelBox(), '100000')
    await user.click(createButton())
    await screen.findByRole('alert')
    await user.click(createButton())
    await waitFor(() => {
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })
  })
})

describe('AlertForm: idempotency key policy in use (FR-044)', () => {
  async function submitTwice(first: Reply, change?: (user: ReturnType<typeof userEvent.setup>) => Promise<void>) {
    const ctx = setup(snapshot(), first, reply(201, alert(9)))
    await ctx.user.type(levelBox(), '100000')
    await ctx.user.click(createButton())
    await screen.findByRole('alert').catch(() => undefined)
    await waitFor(() => {
      expect(createButton()).toBeEnabled()
    })
    if (change) await change(ctx.user)
    await ctx.user.click(createButton())
    await waitFor(() => {
      expect(ctx.http.calls).toHaveLength(2)
    })
    return ctx.http.calls.map((call) => header(call, 'idempotency-key'))
  }

  test.each([
    ['503', reply(503, { code: 'price_unavailable', detail: 'x' })],
    ['500', reply(500, { code: 'internal', detail: 'x' })],
    ['504', reply(504, { code: 'upstream_timeout', detail: 'x' })],
    ['a network error', networkError()],
  ])('the retry after %s reuses the same key', async (_name, first) => {
    const keys = await submitTwice(first)
    expect(keys[0]).toMatch(/^[0-9a-f]{32}$/)
    expect(keys[1]).toBe(keys[0])
  })

  test.each([
    ['400', reply(400, { code: 'level_already_crossed', detail: 'x' })],
    ['429', reply(429, { code: 'rate_limited', detail: 'x' }, { 'retry-after': '1' })],
  ])('after the final answer %s the next request uses a new key', async (_name, first) => {
    const keys = await submitTwice(first)
    expect(keys).toHaveLength(2)
    expectDifferentKeys(keys)
  })

  test('after a 201 the next request uses a new key', async () => {
    const ctx = setup(snapshot(), reply(201, alert(8)), reply(201, alert(9)))
    await ctx.user.type(levelBox(), '100000')
    await ctx.user.click(createButton())
    await waitFor(() => {
      expect(levelBox()).toHaveValue('')
    })
    await ctx.user.type(levelBox(), '100000')
    await ctx.user.click(createButton())
    await waitFor(() => {
      expect(ctx.http.calls).toHaveLength(2)
    })
    expectDifferentKeys(ctx.http.calls.map((c) => header(c, 'idempotency-key')))
  })

  test.each([
    ['the level', () => userEvent.type(levelBox(), '1')],
    ['the note', () => userEvent.type(noteBox(), 'n')],
    ['the symbol', () => userEvent.selectOptions(screen.getByRole('combobox', { name: 'Symbol' }), 'SOLUSDT')],
    ['the condition', () => userEvent.click(screen.getByRole('radio', { name: '↓ crossing down' }))],
  ])('a change of %s after a 5xx gives a new key', async (_name, change) => {
    const keys = await submitTwice(reply(503, { code: 'price_unavailable', detail: 'x' }), async () => {
      await change()
    })
    expect(keys).toHaveLength(2)
    expectDifferentKeys(keys)
  })
})

describe('Cancel (FR-045, D37)', () => {
  test('DELETE /api/alerts/<id>; the status changes only after the 200', async () => {
    const a = alert(1)
    const pending = deferred()
    const { user, http } = setup(snapshot(a), pending.reply)
    await user.click(within(row(a)).getByRole('button', { name: 'Cancel' }))
    expect(http.calls[0]?.url).toBe(`/api/alerts/${a.id}`)
    expect(http.calls[0]?.init.method).toBe('DELETE')
    expect(within(row(a)).getAllByRole('cell')[4]).toHaveTextContent('active')
    expect(within(row(a)).getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
    const cancelled = { ...a, status: 'cancelled', cancelledAt: '2026-12-03T11:00:00.000Z' }
    await act(async () => {
      pending.resolve(new Response(JSON.stringify(cancelled), { status: 200 }))
      await Promise.resolve()
    })
    await waitFor(() => {
      expect(within(row(a)).getAllByRole('cell')[4]).toHaveTextContent('cancelled')
    })
    expect(within(row(a)).queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
  })

  test.each([
    [409, { code: 'alert_not_active', detail: 'x' }, 'Alert already triggered'],
    [404, { code: 'alert_not_found', detail: 'x' }, 'Alert not found'],
    [500, { code: 'internal', detail: 'x' }, 'Could not reach the server, try again'],
    [502, { code: 'upstream_unavailable', detail: 'x' }, 'Could not reach the server, try again'],
    [429, { code: 'rate_limited', detail: 'x' }, 'Too many requests, try again in 2 s'],
  ])('%i shows a toast with the mapped message and leaves the row unchanged', async (status, body, message) => {
    const a = alert(1)
    const headers = status === 429 ? { 'retry-after': '2' } : {}
    const { user } = setup(snapshot(a), reply(status, body, headers))
    await user.click(within(row(a)).getByRole('button', { name: 'Cancel' }))
    const region = screen.getByRole('region', { name: 'Notifications' })
    expect(await within(region).findByRole('alert')).toHaveTextContent(message)
    expect(within(row(a)).getAllByRole('cell')[4]).toHaveTextContent('active')
  })

  test('a network error shows the generic toast', async () => {
    const a = alert(1)
    const { user } = setup(snapshot(a), networkError())
    await user.click(within(row(a)).getByRole('button', { name: 'Cancel' }))
    const region = screen.getByRole('region', { name: 'Notifications' })
    expect(await within(region).findByRole('alert')).toHaveTextContent('Could not reach the server, try again')
  })

  test('a 200 with a malformed body is an error toast, not a status change', async () => {
    const a = alert(1)
    const { user } = setup(snapshot(a), reply(200, { id: a.id }))
    await user.click(within(row(a)).getByRole('button', { name: 'Cancel' }))
    const region = screen.getByRole('region', { name: 'Notifications' })
    expect(await within(region).findByRole('alert')).toBeInTheDocument()
    expect(within(row(a)).getAllByRole('cell')[4]).toHaveTextContent('active')
  })
})

describe('Toasts (FR-046, D38)', () => {
  const errorReply = () => reply(409, { code: 'alert_not_active', detail: 'x' })

  async function cancelAll(alerts: Alert[]) {
    const ctx = setup(snapshot(...alerts), ...alerts.map(errorReply))
    for (const a of alerts) {
      await ctx.user.click(within(row(a)).getByRole('button', { name: 'Cancel' }))
    }
    const region = screen.getByRole('region', { name: 'Notifications' })
    await waitFor(() => {
      expect(ctx.http.calls).toHaveLength(alerts.length)
    })
    return { ...ctx, region }
  }

  test('the notifications region is a polite live region, empty at first', () => {
    setup(snapshot())
    const region = screen.getByRole('region', { name: 'Notifications' })
    expect(region).toHaveAttribute('aria-live', 'polite')
    expect(within(region).queryAllByRole('alert')).toHaveLength(0)
  })

  test('a toast lasts 8 s', async () => {
    const { region, timers } = await cancelAll([alert(1)])
    await waitFor(() => {
      expect(within(region).getAllByRole('alert')).toHaveLength(1)
    })
    timers.advance(7999)
    expect(within(region).getAllByRole('alert')).toHaveLength(1)
    timers.advance(1)
    expect(within(region).queryAllByRole('alert')).toHaveLength(0)
  })

  test('at most 3 are visible, the rest are "+N more"; expiry reveals queued ones', async () => {
    const { region, timers } = await cancelAll([alert(1), alert(2), alert(3), alert(4), alert(5)])
    await waitFor(() => {
      expect(within(region).getAllByRole('alert')).toHaveLength(3)
    })
    expect(within(region).getByText('+2 more')).toBeInTheDocument()
    timers.advance(8000)
    expect(within(region).getAllByRole('alert')).toHaveLength(2)
    expect(within(region).queryByText(/more$/)).not.toBeInTheDocument()
    timers.advance(8000)
    expect(within(region).queryAllByRole('alert')).toHaveLength(0)
  })
})

describe('text only (FR-047, T12)', () => {
  const MARKUP = '<img src=x onerror=alert(1)>'

  test('a note with markup is shown literally and creates no element', () => {
    const a = alert(1, { note: MARKUP })
    const { container } = setup(snapshot(a))
    expect(within(row(a)).getAllByRole('cell')[3]).toHaveTextContent(MARKUP)
    expect(container.querySelector('img')).toBeNull()
  })

  test('markup typed into the form note is not rendered as an element either', async () => {
    const created = alert(9, { note: MARKUP })
    const { user, container } = setup(snapshot(), reply(201, created))
    await user.type(levelBox(), '100000')
    await user.click(noteBox())
    await user.paste(MARKUP)
    await user.click(createButton())
    await waitFor(() => {
      expect(dataRows()).toHaveLength(1)
    })
    expect(within(row(created)).getAllByRole('cell')[3]).toHaveTextContent(MARKUP)
    expect(container.querySelector('img')).toBeNull()
  })

  test('a user id with markup characters is shown as text', () => {
    const { container } = render(
      <AlertsPage initial={snapshot()} uid={MARKUP} deps={{ zone: 'UTC', transport: idleTransport }} />,
    )
    expect(container.querySelector('img')).toBeNull()
    expect(screen.getByText(new RegExp(MARKUP.replace(/[()]/g, '\\$&')))).toBeInTheDocument()
  })
})

describe('timers (FR-048)', () => {
  test('a pending toast timer is cleared on unmount', async () => {
    const a = alert(1)
    const { user, timers, unmount } = setup(snapshot(a), reply(409, { code: 'alert_not_active', detail: 'x' }))
    await user.click(within(row(a)).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => {
      expect(timers.pending()).toBe(1)
    })
    unmount()
    expect(timers.pending()).toBe(0)
  })

  test('a page with no toasts holds no timer', () => {
    const { timers, unmount } = setup(snapshot(alert(1)))
    expect(timers.pending()).toBe(0)
    unmount()
    expect(timers.pending()).toBe(0)
  })

  test('with the real timers nothing is left after unmount', () => {
    vi.useFakeTimers()
    try {
      const { unmount } = render(<AlertsPage initial={snapshot(alert(1))} uid="alice" />)
      unmount()
      expect(vi.getTimerCount()).toBe(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('RootLayout', () => {
  test('wraps the page in <div id="root"> so the shared smoke test finds it', () => {
    const html = renderToStaticMarkup(
      <RootLayout>
        <AlertsPage initial={snapshot()} uid="alice" deps={{ zone: 'UTC', transport: idleTransport }} />
      </RootLayout>,
    )
    expect(html).toContain('<div id="root"><main')
    expect(html).toContain('Price alerts')
  })
})

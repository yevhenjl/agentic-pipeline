import { randomBytes } from 'node:crypto'
import { apiURL, expect } from '../../support/app'
import type { BrowserContext, Locator, Page } from '@playwright/test'

/** A fresh user id per test (letters, digits, "-"). */
export function freshUser(): string {
  return `qs-${randomBytes(6).toString('hex')}`
}

export type ApiAlert = {
  id: string
  symbol: string
  condition: string
  level: string
  note: string
  status: string
  triggeredPrice: string | null
}

/** Signs in by setting the `uid` cookie directly (QS1 and QS15 go through the form / a bad cookie). */
export async function signInAs(context: BrowserContext, uid: string): Promise<void> {
  await context.addCookies([{ name: 'uid', value: uid, domain: '127.0.0.1', path: '/', httpOnly: true, sameSite: 'Lax' }])
}

/** Creates an alert directly on the alerts API (arranging state; the browser never does this). */
export async function createAlert(
  uid: string,
  body: { symbol?: string; condition?: string; level: string; note?: string },
): Promise<ApiAlert> {
  const response = await fetch(`${apiURL}/alerts`, {
    method: 'POST',
    headers: {
      'X-User-Id': uid,
      'Idempotency-Key': `k-${randomBytes(8).toString('hex')}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ symbol: 'BTCUSDT', condition: 'crossing_up', ...body }),
  })
  expect(response.status, await response.clone().text()).toBe(201)
  return (await response.json()) as ApiAlert
}

/** The user's list as the alerts API has it. */
export async function listAlerts(uid: string): Promise<ApiAlert[]> {
  const response = await fetch(`${apiURL}/alerts`, { headers: { 'X-User-Id': uid } })
  expect(response.status).toBe(200)
  return ((await response.json()) as { alerts: ApiAlert[] }).alerts
}

const lastTs = new Map<string, number>()

/** Injects a price tick (manual price mode); `ts` is the current time, strictly increasing per symbol. */
export async function injectTick(symbol: string, price: string): Promise<void> {
  const ts = Math.max(Date.now(), (lastTs.get(symbol) ?? 0) + 1)
  lastTs.set(symbol, ts)
  const response = await fetch(`${apiURL}/__test/ticks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol, price, ts: new Date(ts).toISOString() }),
  })
  expect(response.status, await response.clone().text()).toBe(204)
}

/** The price every scenario starts from (the manual-mode start price of BTCUSDT). */
export const START_PRICE = '97000'

export function resetPrice(): Promise<void> {
  return injectTick('BTCUSDT', START_PRICE)
}

/** Aborts the page's stream requests; returns the function that lets them through again. */
export async function blockStream(page: Page): Promise<() => Promise<void>> {
  const handler = (route: { abort: () => Promise<void> }) => route.abort()
  await page.route('**/api/alerts/stream', handler)
  return () => page.unroute('**/api/alerts/stream', handler)
}

/** Locators of the UI contract (roles and labels only). */
export function view(page: Page) {
  const table = page.getByRole('table', { name: 'Alerts' })
  const form = page.getByRole('form', { name: 'New alert' })
  const notifications = page.getByRole('region', { name: 'Notifications' })
  return {
    indicator: page.getByRole('status', { name: 'Connection' }),
    banner: page.getByRole('alert').filter({ hasText: 'Could not load alerts' }),
    price: page.getByLabel('Current price'),
    table,
    rows: table.getByRole('row').filter({ has: page.getByRole('cell') }),
    empty: page.getByText('No alerts yet'),
    form,
    symbol: form.getByRole('combobox', { name: 'Symbol' }),
    up: form.getByRole('radio', { name: /crossing up/ }),
    level: form.getByRole('textbox', { name: 'Level' }),
    note: form.getByRole('textbox', { name: 'Note' }),
    submit: form.getByRole('button', { name: 'Create alert' }),
    formError: form.getByRole('alert'),
    notifications,
    toasts: notifications.getByRole('alert'),
    more: notifications.getByText(/^\+\d+ more$/),
  }
}

/** The cells of one table row by column name. */
export function cells(row: Locator) {
  const cell = (index: number) => row.getByRole('cell').nth(index)
  return {
    symbol: cell(0),
    condition: cell(1),
    level: cell(2),
    note: cell(3),
    status: cell(4),
    created: cell(5),
    triggeredPrice: cell(6),
    triggeredAt: cell(7),
    cancel: row.getByRole('button', { name: 'Cancel' }),
  }
}

/** Opens `/alerts` as the user (cookie set directly) and waits for `live`. */
export async function openLive(page: Page, uid: string, path: string): Promise<void> {
  await signInAs(page.context(), uid)
  await page.goto(path)
  await expect(view(page).indicator).toHaveText('live')
}

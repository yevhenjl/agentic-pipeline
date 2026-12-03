import { apiURL, appPath, backend, expect, test } from '../../support/app'
import type { Locator } from '@playwright/test'
import {
  blockStream,
  cells,
  createAlert,
  freshUser,
  injectTick,
  listAlerts,
  openLive,
  resetPrice,
  signInAs,
  START_PRICE,
  view,
} from './helpers'

// One test per non-manual scenario of specs/003-price-alerts/quickstart.md (QS16 is a manual look-and-feel check).
// Locators use only the plan's UI contract (roles and labels); state is arranged through the alerts API.

test.beforeEach(async () => {
  // Earlier tests moved the BTCUSDT price; every scenario starts from the same one.
  await resetPrice()
})

test('T-004-QS1: first visit, sign-in and the empty state', async ({ page, context, consoleErrors }) => {
  const ui = view(page)
  const uid = freshUser()
  await page.goto(appPath)
  const signIn = page.getByRole('form', { name: 'Sign in' })
  await expect(signIn).toBeVisible()
  await expect(ui.form).toHaveCount(0)
  await expect(ui.indicator).toHaveCount(0)

  const field = signIn.getByRole('textbox', { name: 'Sign in as' })
  await field.fill('a b')
  await signIn.getByRole('button', { name: 'Sign in' }).click()
  await expect(field).toHaveAttribute('aria-invalid', 'true')
  await expect(field).toHaveAccessibleDescription(/\S/)
  await expect(signIn).toBeVisible()
  expect((await context.cookies()).find((cookie) => cookie.name === 'uid')).toBeUndefined()

  await field.fill(uid)
  await signIn.getByRole('button', { name: 'Sign in' }).click()
  await expect(ui.empty).toBeVisible({ timeout: 3_000 })
  await expect(ui.indicator).toHaveText('live', { timeout: 3_000 })
  await expect(ui.price).toHaveText(START_PRICE, { timeout: 1_000 })
  expect((await context.cookies()).find((cookie) => cookie.name === 'uid')?.value).toBe(uid)
  expect(consoleErrors).toEqual([])
})

test('T-004-QS2: create an alert from the form', async ({ page }) => {
  const ui = view(page)
  const posts: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/alerts') posts.push(request.url())
  })
  await openLive(page, freshUser(), appPath)
  await expect(ui.empty).toBeVisible()

  await ui.submit.click()
  await expect(ui.level).toHaveAttribute('aria-invalid', 'true')
  await expect(ui.level).toHaveAccessibleDescription(/\S/)
  await page.waitForTimeout(500)
  expect(posts).toEqual([])

  await ui.symbol.selectOption('BTCUSDT')
  await ui.up.check()
  await ui.level.fill('100000.50')
  await ui.note.fill('  take profit  ')
  await ui.submit.click()
  await expect(ui.rows).toHaveCount(1, { timeout: 2_000 })
  const row = cells(ui.rows.first())
  await expect(row.symbol).toHaveText('BTCUSDT')
  await expect(row.condition).toHaveText('↑')
  await expect(row.level).toHaveText('100000.5')
  await expect(row.note).toHaveText('take profit')
  await expect(row.status).toContainText('active')
  await expect(row.cancel).toBeVisible()
  await expect(ui.level).toHaveValue('')
  await expect(ui.note).toHaveValue('')
  await page.waitForTimeout(2_000)
  await expect(ui.rows).toHaveCount(1)
  expect(posts).toHaveLength(1)
})

test('T-004-QS3: a rejected create shows one error line', async ({ page }) => {
  const ui = view(page)
  await openLive(page, freshUser(), appPath)
  await ui.level.fill('90000')
  await ui.note.fill('too low')
  await ui.submit.click()
  await expect(ui.formError).toHaveCount(1, { timeout: 2_000 })
  await expect(ui.formError).toContainText(/already crossed/)
  await expect(ui.rows).toHaveCount(0)
  await expect(ui.level).toHaveValue('90000')
  await expect(ui.note).toHaveValue('too low')
})

test('T-004-QS4: an alert triggers live with a toast', async ({ page }) => {
  const ui = view(page)
  await openLive(page, freshUser(), appPath)
  await ui.level.fill('100000')
  await ui.note.fill('tp')
  await ui.submit.click()
  const row = cells(ui.rows.first())
  await expect(row.status).toContainText('active')

  await injectTick('BTCUSDT', '99999.99')
  await page.waitForTimeout(1_000)
  await expect(row.status).toContainText('active')
  await expect(ui.toasts).toHaveCount(0)

  await injectTick('BTCUSDT', '100000.12')
  await expect(row.status).toContainText('triggered', { timeout: 1_000 })
  await expect(row.triggeredPrice).toHaveText('100000.12')
  await expect(row.triggeredAt).toHaveText(/\d{2}:\d{2}:\d{2}/)
  await expect(row.cancel).toHaveCount(0)
  await expect(ui.toasts).toHaveCount(1)
  const shownAt = Date.now()
  await expect(ui.toasts.first()).toContainText('BTCUSDT ↑ 100000 — triggered at 100000.12')
  await expect(ui.toasts.first()).toContainText('tp')

  await expect(ui.toasts).toHaveCount(0, { timeout: 10_000 })
  const lasted = Date.now() - shownAt
  expect(lasted).toBeGreaterThanOrEqual(7_000)
  expect(lasted).toBeLessThanOrEqual(9_000)
})

test('T-004-QS5: cancel an active alert', async ({ page }) => {
  const ui = view(page)
  const uid = freshUser()
  await createAlert(uid, { level: '100000' })
  let dialogs = 0
  page.on('dialog', (dialog) => {
    dialogs += 1
    void dialog.dismiss()
  })
  await openLive(page, uid, appPath)
  const row = cells(ui.rows.first())
  await row.cancel.click()
  await expect(row.status).toContainText('cancelled', { timeout: 2_000 })
  await expect(row.cancel).toHaveCount(0)
  expect(dialogs).toBe(0)
})

test('T-004-QS6: two tabs stay in sync', async ({ page, context }) => {
  const uid = freshUser()
  const a = view(page)
  await openLive(page, uid, appPath)
  const pageB = await context.newPage()
  await pageB.goto(appPath)
  const b = view(pageB)
  await expect(b.indicator).toHaveText('live')

  await a.level.fill('100000')
  await a.note.fill('shared')
  await a.submit.click()
  await expect(b.rows).toHaveCount(1, { timeout: 1_000 })
  await expect(cells(b.rows.first()).note).toHaveText('shared')
  await expect(cells(b.rows.first()).status).toContainText('active')

  await cells(b.rows.first()).cancel.click()
  await expect(cells(a.rows.first()).status).toContainText('cancelled', { timeout: 1_000 })
})

test('T-004-QS7: the first list is rendered by the server', async ({ browser, baseURL }) => {
  const uid = freshUser()
  await createAlert(uid, { level: '100000' })
  await createAlert(uid, { level: '110000' })
  const context = await browser.newContext({ baseURL, javaScriptEnabled: false })
  try {
    await signInAs(context, uid)
    const page = await context.newPage()
    await page.goto(appPath)
    const ui = view(page)
    await expect(ui.rows).toHaveCount(2)
    await expect(cells(ui.rows.nth(0)).level).toHaveText('110000')
    await expect(cells(ui.rows.nth(1)).level).toHaveText('100000')
  } finally {
    await context.close()
  }
})

test('T-004-QS8: alerts API down when the page loads, then back', async ({ page }) => {
  const ui = view(page)
  const uid = freshUser()
  backend.stop()
  await signInAs(page.context(), uid)
  await page.goto(appPath)
  await expect(ui.banner).toBeVisible({ timeout: 7_000 })
  await expect(ui.indicator).toHaveText('reconnecting', { timeout: 7_000 })
  await expect(ui.rows).toHaveCount(0)

  await page.waitForTimeout(3_000)
  backend.start()
  await createAlert(uid, { level: '100000', note: 'after outage' })
  await expect(ui.indicator).toHaveText('live', { timeout: 15_000 })
  await expect(ui.banner).toHaveCount(0)
  await expect(ui.rows).toHaveCount(1)
  await expect(cells(ui.rows.first()).note).toHaveText('after outage')
})

test('T-004-QS9: a trigger missed during a stream outage is replayed', async ({ page }) => {
  const ui = view(page)
  const uid = freshUser()
  await createAlert(uid, { level: '100000' })
  const unblock = await blockStream(page)
  await signInAs(page.context(), uid)
  await page.goto(appPath)
  await expect(ui.rows).toHaveCount(1)
  const row = cells(ui.rows.first())
  await expect(row.status).toContainText('active')
  await expect(ui.indicator).not.toHaveText('live')

  await page.waitForTimeout(2_000)
  await injectTick('BTCUSDT', '100000.12')
  await page.waitForTimeout(500)
  await expect(row.status).toContainText('active')
  await expect(ui.toasts).toHaveCount(0)

  await unblock()
  await expect(ui.indicator).toHaveText('live', { timeout: 3_000 })
  await expect(row.status).toContainText('triggered')
  await expect(row.triggeredPrice).toHaveText('100000.12')
  await expect(ui.toasts).toHaveCount(1)
  await expect(ui.toasts.first()).toContainText('triggered at 100000.12')

  await page.reload()
  await expect(ui.rows).toHaveCount(1)
  await expect(cells(ui.rows.first()).status).toContainText('triggered')
  await expect(cells(ui.rows.first()).triggeredPrice).toHaveText('100000.12')
})

test('T-004-QS10: an alerts API restart forces a resync', async ({ page, consoleErrors }) => {
  const ui = view(page)
  const uid = freshUser()
  await createAlert(uid, { level: '100000' })
  await openLive(page, uid, appPath)
  await expect(ui.rows).toHaveCount(1)

  backend.stop()
  await expect(ui.indicator).toHaveText('reconnecting', { timeout: 2_000 })
  await expect(ui.rows).toHaveCount(1)
  await expect(ui.table).toHaveAttribute('data-stale', 'true')

  await page.waitForTimeout(4_000)
  backend.start()
  await expect(ui.indicator).toHaveText('live', { timeout: 15_000 })
  await expect(ui.empty).toBeVisible()
  await expect(ui.rows).toHaveCount(0)
  // The relay answers 502/504 by contract while the API is down; the browser logs those itself.
  // Every other console error and every page error still fails the scenario.
  const relayDown = /^Failed to load resource: the server responded with a status of (502|504)\b/
  expect(consoleErrors.filter((message) => !relayDown.test(message))).toEqual([])
})

test('T-004-QS11: reconnect backs off and recovers after repeated failures', async ({ page }) => {
  const ui = view(page)
  await openLive(page, freshUser(), appPath)
  const attempts: number[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/alerts/stream') attempts.push(Date.now())
  })
  backend.stop()
  const stoppedAt = Date.now()
  await page.waitForTimeout(9_000 - (Date.now() - stoppedAt))

  expect(attempts.length).toBeGreaterThanOrEqual(3)
  expect(attempts.length).toBeLessThanOrEqual(5)
  const gaps = attempts.slice(1).map((at, index) => at - (attempts[index] ?? at))
  for (let i = 1; i < gaps.length; i += 1) expect(gaps[i]).toBeGreaterThan(gaps[i - 1] ?? 0)
  for (const gap of gaps) expect(gap).toBeLessThanOrEqual(12_000)

  backend.start()
  await expect(ui.indicator).toHaveText('live', { timeout: 15_000 })
})

test('T-004-QS12: prices move in random mode, throttled', async ({ page, request }) => {
  const ui = view(page)
  backend.restart({ appEnv: 'ALERTS_PRICE_MODE=random' })
  await openLive(page, freshUser(), appPath)
  const shape = /^\d+(\.\d{1,2})?$/
  await expect(ui.price).toHaveText(shape)
  const first = await ui.price.textContent()
  await expect(ui.price).not.toHaveText(first ?? '', { timeout: 3_000 })

  const shown = await ui.price.evaluate(
    (element) =>
      new Promise<string[]>((resolve) => {
        const values = [element.textContent ?? '']
        const observer = new MutationObserver(() => {
          const text = element.textContent ?? ''
          if (text !== values[values.length - 1]) values.push(text)
        })
        observer.observe(element, { childList: true, characterData: true, subtree: true })
        setTimeout(() => {
          observer.disconnect()
          resolve(values)
        }, 5_000)
      }),
  )
  expect(shown.length - 1).toBeLessThanOrEqual(11)
  for (const value of shown) expect(value).toMatch(shape)

  const response = await request.post(`${apiURL}/__test/ticks`, {
    data: { symbol: 'BTCUSDT', price: '97000', ts: new Date().toISOString() },
  })
  expect(response.status()).toBe(404)
})

test('T-004-QS13: notes are shown as text', async ({ page, consoleErrors }) => {
  const ui = view(page)
  const uid = freshUser()
  const note = '<img src=x onerror="window.__xss=1">'
  await createAlert(uid, { level: '100000', note })
  await openLive(page, uid, appPath)
  await expect(cells(ui.rows.first()).note).toHaveText(note)

  await injectTick('BTCUSDT', '100000.12')
  await expect(ui.toasts).toHaveCount(1)
  await expect(ui.toasts.first()).toContainText(note)
  expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined()
  expect(consoleErrors).toEqual([])
})

test('T-004-QS14: many triggers at once collapse into "+N more"', async ({ page }) => {
  const ui = view(page)
  const uid = freshUser()
  for (const level of ['97100', '97200', '97300', '97400', '97500']) await createAlert(uid, { level })
  await openLive(page, uid, appPath)
  await expect(ui.rows).toHaveCount(5)

  await injectTick('BTCUSDT', '97600')
  for (let i = 0; i < 5; i += 1) await expect(cells(ui.rows.nth(i)).status).toContainText('triggered', { timeout: 1_000 })
  await expect(ui.toasts).toHaveCount(3)
  await expect(ui.more).toHaveText('+2 more')
  const tickAt = Date.now()

  // Each toast lasts 8 s from when it becomes visible: the queued two replace the first three.
  await expect(ui.toasts).toHaveCount(2, { timeout: 10_000 })
  await expect(ui.more).toHaveCount(0)
  await expect(ui.toasts.filter({ hasText: '97400' })).toHaveCount(1)
  await expect(ui.toasts.filter({ hasText: '97500' })).toHaveCount(1)
  await expect(ui.toasts).toHaveCount(0, { timeout: 18_000 - (Date.now() - tickAt) })
})

test('T-004-QS15: identity cannot be chosen by the browser', async ({ page, request, baseURL, browser }) => {
  // 1. An invalid cookie: the sign-in form is shown and the response deletes the cookie.
  const bad = await browser.newContext({ baseURL, extraHTTPHeaders: { Cookie: 'uid=bad value!' } })
  try {
    const badPage = await bad.newPage()
    const response = await badPage.goto(appPath)
    await expect(badPage.getByRole('form', { name: 'Sign in' })).toBeVisible()
    const setCookie = (await response?.headerValue('set-cookie')) ?? ''
    expect(setCookie).toMatch(/uid=;/)
    expect(setCookie).toMatch(/Max-Age=0|Expires=Thu, 01 Jan 1970/i)
  } finally {
    await bad.close()
  }

  // 2. A browser-sent X-User-Id is dropped: the alert belongs to the cookie's user.
  const ui = view(page)
  const uid = freshUser()
  await openLive(page, uid, appPath)
  const status = await page.evaluate(async () => {
    const result = await fetch('/api/alerts', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': 'k-qs15-identity',
        'X-User-Id': 'someone-else',
      },
      body: JSON.stringify({ symbol: 'BTCUSDT', condition: 'crossing_up', level: '100000' }),
    })
    return result.status
  })
  expect(status).toBe(201)
  await expect(ui.rows).toHaveCount(1)
  expect(await listAlerts('someone-else')).toEqual([])
  expect(await listAlerts(uid)).toHaveLength(1)

  // 3. The test endpoint is not relayed.
  expect((await request.post(`${baseURL}/api/__test/ticks`, { data: {} })).status()).toBe(404)
  expect((await request.get(`${baseURL}/api/alerts/../__test/ticks`)).status()).toBe(404)
})

test('T-004-QS17: create an alert without a note', async ({ page }) => {
  const ui = view(page)
  const posts: (string | null)[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/alerts') posts.push(request.postData())
  })
  await openLive(page, freshUser(), appPath)
  await expect(ui.empty).toBeVisible()

  // 1. An empty note is left out of the request.
  await ui.symbol.selectOption('BTCUSDT')
  await ui.up.check()
  await ui.level.fill('100000')
  await ui.submit.click()
  await expect(ui.rows).toHaveCount(1, { timeout: 2_000 })
  const row = cells(ui.rows.first())
  await expect(row.symbol).toHaveText('BTCUSDT')
  await expect(row.condition).toHaveText('↑')
  await expect(row.level).toHaveText('100000')
  await expect(row.note).toHaveText('')
  await expect(row.status).toContainText('active')
  await expect(ui.formError).toHaveCount(0)
  expect(posts).toHaveLength(1)
  const sent: unknown = JSON.parse(posts[0] ?? 'null')
  expect(sent).toEqual({ symbol: 'BTCUSDT', condition: 'crossing_up', level: '100000' })

  // 2. A rejection of the same form is still one error line, with nothing under Note.
  await ui.level.fill('90000')
  await ui.submit.click()
  await expect(ui.formError).toHaveCount(1, { timeout: 2_000 })
  await expect(ui.formError).toContainText(/already crossed/)
  await expect(ui.note).not.toHaveAttribute('aria-invalid', 'true')
  await expect(ui.rows).toHaveCount(1)
})

test('T-004-QS18: the page fits 375 px with data', async ({ page }) => {
  const ui = view(page)
  const uid = freshUser()
  await createAlert(uid, { symbol: 'SOLUSDT', level: '123456789012.12345678', note: 'x'.repeat(140) })
  await createAlert(uid, { level: '100000.5', note: 'take profit' })
  await createAlert(uid, { level: '100000' })
  await injectTick('BTCUSDT', '100000.12')

  await page.setViewportSize({ width: 375, height: 800 })
  await openLive(page, uid, appPath)
  await expect(ui.rows).toHaveCount(3)
  await expect(ui.rows.filter({ hasText: 'triggered' })).toHaveCount(1, { timeout: 2_000 })

  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth)

  for (const index of [0, 1, 2]) {
    const row = cells(ui.rows.nth(index))
    const visible = [row.symbol, row.level, row.status]
    if ((await row.cancel.count()) > 0) visible.push(row.cancel)
    for (const target of visible) {
      await expect(target).toBeVisible()
      const box = await target.boundingBox()
      expect(box).not.toBeNull()
      expect(box?.x).toBeGreaterThanOrEqual(0)
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(innerWidth)
    }
  }
  // The longest level is shown whole (it may wrap, never be cut).
  await expect(ui.rows.filter({ hasText: '123456789012.12345678' })).toHaveCount(1)
})

/**
 * The words of `scope` that the browser split across lines. A Range over one word has one client rect per line it
 * occupies, so more than one distinct `top` means the word broke inside itself. Breaking between words is allowed
 * (a header such as "Triggered price" may wrap), which is what FR-045 asks: no break inside a word.
 */
async function brokenWords(scope: Locator): Promise<string[]> {
  return scope.evaluate((root) => {
    const broken: string[] = []
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node.textContent ?? ''
      for (const match of text.matchAll(/\S+/g)) {
        const range = document.createRange()
        range.setStart(node, match.index)
        range.setEnd(node, match.index + match[0].length)
        const tops = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top)))
        if (tops.size > 1) broken.push(match[0])
      }
    }
    return broken
  })
}

test('T-004-QS19: medium and wide windows keep values whole', async ({ page }) => {
  const ui = view(page)
  const uid = freshUser()
  await createAlert(uid, { symbol: 'SOLUSDT', level: '123456789012.12345678', note: 'x'.repeat(140) })
  await createAlert(uid, { level: '100000.5', note: 'take profit' })
  await createAlert(uid, { level: '100000' })
  await injectTick('BTCUSDT', '100000.12')

  await page.setViewportSize({ width: 700, height: 800 })
  await openLive(page, uid, appPath)
  await expect(ui.rows).toHaveCount(3)
  await expect(ui.rows.filter({ hasText: 'triggered' })).toHaveCount(1, { timeout: 2_000 })

  // 375 px (cards), 1440 px and 901 px (the narrowest table) are checked as well: the rule holds at any width.
  for (const width of [700, 1280, 375, 1440, 901]) {
    await page.setViewportSize({ width, height: 800 })
    const { scrollWidth, innerWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }))
    expect(scrollWidth, `no horizontal scroll at ${width} px`).toBeLessThanOrEqual(innerWidth)

    for (const index of [0, 1, 2]) {
      // Everything but the note (which wraps anywhere): symbol, condition, level, status (with its Cancel button),
      // created time, triggered price, triggered time. Plain `td` locators: the cards hide empty cells, and a hidden
      // cell has no `cell` role (an empty one has no words to break anyway).
      const td = (column: number) => ui.rows.nth(index).locator('td').nth(column)
      const values = {
        symbol: td(0),
        condition: td(1),
        level: td(2),
        status: td(4),
        created: td(5),
        triggeredPrice: td(6),
        triggeredAt: td(7),
      }
      for (const [name, target] of Object.entries(values)) {
        expect(await brokenWords(target), `${name} of row ${index} at ${width} px`).toEqual([])
      }
    }
    expect(await brokenWords(ui.table.locator('thead')), `headers at ${width} px`).toEqual([])
  }
  // The triggered row really has the values the check above is about.
  await expect(cells(ui.rows.filter({ hasText: 'triggered' }).first()).triggeredPrice).toHaveText('100000.12')
})

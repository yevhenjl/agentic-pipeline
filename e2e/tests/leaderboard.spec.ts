import { apiURL, appPath, backend, expect, test } from '../support/app'
import type { Page } from '@playwright/test'

const PNL = /^([+-]\d+\.\d{2}|0\.00)%$/

// The leaderboard section renders: status (role=status), table "Leaderboard" with the top rows in the
// first <tbody>, the current user's row marked aria-current, and the pinned standing (data-testid) under a separator.
function view(page: Page) {
  const table = page.getByRole('table', { name: 'Leaderboard' })
  return {
    status: page.getByRole('region', { name: 'Tournament leaderboard' }).getByRole('status'),
    table,
    topRows: table.locator('tbody:not(.lb-pinned) tr'),
    pnlCells: table.locator('tbody:not(.lb-pinned) tr td:nth-child(3)'),
    currentRows: table.locator('tr[aria-current="true"]'),
    pinned: table.getByTestId('pinned-standing'),
    arrows: table.getByRole('img', { name: /moved (up|down)/ }),
  }
}

test('T-003-QS1: first load reaches live with 20 formatted rows', async ({ page, consoleErrors }) => {
  const lb = view(page)
  await page.goto(appPath)
  await expect(lb.status).toHaveText('live')
  await expect(lb.topRows).toHaveCount(20)
  const texts = await lb.pnlCells.allTextContents()
  expect(texts).toHaveLength(20)
  for (const text of texts) expect(text).toMatch(PNL)
  expect(consoleErrors).toEqual([])
})

test('T-003-QS2: live data moves', async ({ page }) => {
  const lb = view(page)
  await page.goto(appPath)
  await expect(lb.status).toHaveText('live')
  await expect(lb.topRows).toHaveCount(20)
  const initial = (await lb.pnlCells.allTextContents()).join('|')

  // Arrows may be short-lived, so remember whether each condition was seen at any poll.
  let changed = false
  let arrow = false
  await expect
    .poll(
      async () => {
        if (!changed) changed = (await lb.pnlCells.allTextContents()).join('|') !== initial
        if (!arrow) arrow = (await lb.arrows.count()) > 0
        return changed && arrow
      },
      { timeout: 15_000, intervals: [100] },
    )
    .toBe(true)
})

test('T-003-QS3: current user is highlighted inside the table or pinned, never both', async ({ page }) => {
  const lb = view(page)
  await page.goto(appPath)
  await expect(lb.status).toHaveText('live')
  await expect(lb.topRows).toHaveCount(20)

  const inTable = await lb.table.locator('tbody:not(.lb-pinned) tr[aria-current="true"]').count()
  const pinned = await lb.pinned.count()
  expect(inTable + pinned).toBe(1)
  await expect(lb.currentRows).toHaveCount(1)
  const row = lb.currentRows.first()
  await expect(row).toContainText('demo-user')
  if (pinned === 1) {
    const rank = Number((await row.locator('td').first().textContent()) ?? '')
    expect(rank).toBeGreaterThan(20)
  }
})

test('T-003-QS4: recovers after an outage longer than the first retry', async ({ page, consoleErrors }) => {
  const lb = view(page)
  await page.goto(appPath)
  await expect(lb.status).toHaveText('live')
  await expect(lb.topRows).toHaveCount(20)
  await expect(lb.table).not.toHaveClass(/dimmed/)

  backend.stop()
  await expect(lb.status).toHaveText('reconnecting')
  await expect(lb.table).toBeVisible()
  await expect(lb.table).toHaveClass(/dimmed/)
  await expect(lb.topRows).toHaveCount(20)
  await page.waitForTimeout(3_000) // several reconnect attempts fail (~500, 1000, 2000 ms)
  await expect(lb.status).toHaveText('reconnecting')

  backend.start()
  await expect(lb.status).toHaveText('live', { timeout: 12_000 })
  await expect(lb.table).not.toHaveClass(/dimmed/)
  await expect(lb.topRows).toHaveCount(20)

  // Failed requests / WebSocket handshakes during the outage are expected; anything else is not.
  const unexpected = consoleErrors.filter(
    (e) => !/WebSocket connection to .* failed|Failed to load resource|ECONNREFUSED|ERR_CONNECTION|status of 50\d/i.test(e),
  )
  expect(unexpected).toEqual([])
})

test('T-003-QS7: first trade on an empty tournament shows the user without reload', async ({ page, consoleErrors }) => {
  backend.restart({ appEnv: '' }) // backend without TOURNAMENT_SEED_DEMO
  const lb = view(page)
  const section = page.getByRole('region', { name: 'Tournament leaderboard' })
  await page.goto(appPath)
  await expect(lb.status).toHaveText('live')
  await expect(section.getByText('No participants yet')).toBeVisible()
  await expect(section.getByText('You have not traded in this tournament yet')).toBeVisible()

  const response = await page.request.post(`${apiURL}/tournaments/demo/trades`, {
    headers: { 'X-User-Id': 'demo-user', 'Idempotency-Key': `qs7-${Date.now()}-${Math.random().toString(36).slice(2)}` },
    data: { user_id: 'demo-user', symbol: 'BTCUSDT', side: 'buy', qty: '0.05' },
  })
  expect(response.status()).toBe(201)

  await expect(lb.currentRows).toHaveCount(1, { timeout: 2_000 })
  await expect(lb.currentRows.first()).toContainText('demo-user')
  await expect(lb.currentRows.first().locator('td').first()).toHaveText('1')
  await expect(section.getByText('No participants yet')).toHaveCount(0)
  await expect(section.getByText('You have not traded in this tournament yet')).toHaveCount(0)
  expect(consoleErrors).toEqual([])
})

test('T-003-QS8: no horizontal scroll at 375 px', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  const lb = view(page)
  await page.goto(appPath)
  await expect(lb.status).toHaveText('live')
  await expect(lb.topRows).toHaveCount(20)

  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth)

  const statusBox = await lb.status.boundingBox()
  expect(statusBox).not.toBeNull()
  expect(statusBox!.x + statusBox!.width).toBeLessThanOrEqual(innerWidth)
  const cells = page.locator('section[aria-label="Tournament leaderboard"] .lb-move')
  const count = await cells.count()
  expect(count).toBeGreaterThan(0)
  for (let i = 0; i < count; i++) {
    const box = await cells.nth(i).boundingBox()
    expect(box).not.toBeNull()
    expect(box!.x + box!.width).toBeLessThanOrEqual(innerWidth)
  }
})

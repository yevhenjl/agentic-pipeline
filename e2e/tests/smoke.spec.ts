import { appPath, expect, test } from '../support/app'

// Regression guard for every task: the app opens and the console stays clean.
// Scenario tests live next to this file, one or more per quickstart ID.
test('app opens without console errors', async ({ page, consoleErrors }) => {
  await page.goto(appPath)
  await expect(page.locator('#root')).not.toBeEmpty()
  await page.waitForTimeout(1_000) // let initial requests and sockets settle
  expect(consoleErrors).toEqual([])
})

// Every UI task: a phone-width window shows the whole page without horizontal scrolling
// (T-003: a fixed-width panel clipped its status badge at 375 px; only the browser check saw it).
test('app fits a 375 px wide window', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  await page.goto(appPath)
  await expect(page.locator('#root')).not.toBeEmpty()
  await page.waitForTimeout(1_000)
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth)
})

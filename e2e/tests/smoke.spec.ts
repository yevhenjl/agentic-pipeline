import { appPath, expect, test } from '../support/app'

// Regression guard for every task: the app opens and the console stays clean.
// Scenario tests live next to this file, one or more per quickstart ID.
test('app opens without console errors', async ({ page, consoleErrors }) => {
  await page.goto(appPath)
  await expect(page.locator('#root')).not.toBeEmpty()
  await page.waitForTimeout(1_000) // let initial requests and sockets settle
  expect(consoleErrors).toEqual([])
})

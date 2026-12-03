import { execFileSync } from 'node:child_process'
import { test as base, expect } from '@playwright/test'

export { expect }

/** Page path of the app under test (APP_PATH in .ai/serve.env). */
export const appPath = process.env.APP_PATH ?? '/'
/** Backend base URL, for arranging state through the API (e.g. placing trades). */
export const apiURL = process.env.API_URL ?? 'http://127.0.0.1:8000'

const taskBin = process.env.TASK_BIN ?? '../.ai/bin/task'
const serve = (action: string): void => {
  execFileSync(taskBin, ['serve', action], { stdio: 'inherit' })
}

/** Control the real backend process, e.g. to test reconnect after an outage. */
export const backend = {
  stop: () => serve('stop-backend'),
  start: () => serve('start-backend'),
  restart: () => serve('restart-backend'),
}

/**
 * Scenario tests: put the quickstart ID in the title, e.g.
 *   test('T-003-QS2: reconnects after the backend was down for 15 s', async ({ page, consoleErrors }) => { … })
 * `consoleErrors` collects console errors and uncaught page errors of the test.
 * Whatever a test does to the backend, it is running again before the next test starts.
 */
export const test = base.extend<{ consoleErrors: string[]; backendUp: void }>({
  consoleErrors: async ({ page }, use) => {
    const errors: string[] = []
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    page.on('pageerror', (e) => errors.push(e.message))
    await use(errors)
  },
  backendUp: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      await use()
      backend.start()
    },
    { auto: true },
  ],
})

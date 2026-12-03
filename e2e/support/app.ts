import { execFileSync } from 'node:child_process'
import { test as base, expect } from '@playwright/test'

export { expect }

/** Page path of the app under test (APP_PATH in .ai/serve.env). */
export const appPath = process.env.APP_PATH ?? '/'
/** Backend base URL, for arranging state through the API (e.g. placing trades). */
export const apiURL = process.env.API_URL ?? 'http://127.0.0.1:8000'

const taskBin = process.env.TASK_BIN ?? '../.ai/bin/task'
// `.ai/bin/task e2e` sets SERVE_APP to the recipe under test (.ai/serve.env or .ai/serve.d/<app>.env);
// it is inherited below, so backend controls act on the same app the test runs against.
const serve = (action: string, appEnv?: string): void => {
  const env = appEnv === undefined ? process.env : { ...process.env, SERVE_APP_ENV: appEnv }
  execFileSync(taskBin, ['serve', action], { stdio: 'inherit', env })
}

/** True while the backend runs with an APP_ENV other than the recipe's; reset after each test. */
let overridden = false

/**
 * Control the real backend process, e.g. to test reconnect after an outage.
 * `restart({ appEnv: '' })` runs it with these environment variables instead of APP_ENV from
 * .ai/serve.env (here: without demo seeding); the next test gets the recipe's backend again.
 */
export const backend = {
  stop: () => serve('stop-backend'),
  start: () => serve('start-backend'),
  restart: (opts: { appEnv?: string } = {}) => {
    serve('restart-backend', opts.appEnv)
    if (opts.appEnv !== undefined) overridden = true
  },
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
      if (overridden) {
        overridden = false
        serve('restart-backend')
      } else {
        backend.start()
      }
    },
    { auto: true },
  ],
})

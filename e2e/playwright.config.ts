import { defineConfig, devices } from '@playwright/test'

// Run through `.ai/bin/task e2e`: it starts the app from `.ai/serve.env` and passes
// BASE_URL / API_URL / APP_PATH / TASK_BIN. Playwright does not start servers itself,
// so a test can stop and restart the backend (see support/app.ts).
export default defineConfig({
  testDir: './tests',
  workers: 1, // tests share one backend and may restart it
  fullyParallel: false,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['line']],
  outputDir: './test-results',
  use: {
    baseURL: process.env.BASE_URL ?? 'http://127.0.0.1:5173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // Optional: a locally installed Chrome instead of Playwright's Chromium.
    launchOptions: process.env.E2E_CHROME_PATH ? { executablePath: process.env.E2E_CHROME_PATH } : {},
  },
  projects: [
    {
      name: 'chromium',
      // E2E_BROWSER_CHANNEL (e.g. 'chrome', set in .ai/local.env) uses an installed browser
      // instead of the bundled Chromium.
      use: { ...devices['Desktop Chrome'], channel: process.env.E2E_BROWSER_CHANNEL || undefined },
    },
  ],
})

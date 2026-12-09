import path from 'node:path'
import { defineConfig, devices } from '@playwright/test'

/**
 * Visitor journey suite (I058). Runs against any deployed base URL and starts no server
 * (the old e2e config's dev server deletes the build folder, so it must never be used here).
 *
 *   JOURNEY_BASE_URL   default http://127.0.0.1:3009 (staging). Production runs are read-only.
 *   JOURNEY_OUTPUT_DIR default /home/reentrymap/journey-runs/<timestamp> (never inside the repo)
 *   JOURNEY_CHROME     default /usr/local/bin/chrome-agentbrowser (sandboxed Chrome)
 *   JOURNEY_DB         default reentry_map_staging (read-only SELECTs for expected values)
 *   JOURNEY_WORKERS    default 3
 */
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
// Set once in the main process; workers inherit it, so every part of a run shares one folder.
process.env.JOURNEY_OUTPUT_DIR ||= `/home/reentrymap/journey-runs/${stamp}`
// One marker per run for everything the writing journeys create ("QA journey <run id> ...").
process.env.JOURNEY_RUN_ID ||= stamp.replace(/\..*$/, '').replace(/[^0-9TZ]/g, '')
const outputDir = process.env.JOURNEY_OUTPUT_DIR
const baseURL = (process.env.JOURNEY_BASE_URL || 'http://127.0.0.1:3009').replace(/\/+$/, '')

const launchOptions = {
  executablePath: process.env.JOURNEY_CHROME || '/usr/local/bin/chrome-agentbrowser',
  chromiumSandbox: true,
}

export default defineConfig({
  testDir: './e2e/journeys',
  testMatch: '**/*.spec.ts',
  outputDir: path.join(outputDir, 'test-results'),
  fullyParallel: true,
  forbidOnly: true,
  retries: 0,
  workers: Number(process.env.JOURNEY_WORKERS || 3),
  timeout: 120_000,
  expect: { timeout: 10_000 },
  reporter: [
    ['list'],
    ['html', { outputFolder: path.join(outputDir, 'playwright-report'), open: 'never' }],
    ['./e2e/journeys/lib/reporter.ts'],
  ],
  use: {
    baseURL,
    locale: 'en-US',
    timezoneId: 'America/Los_Angeles',
    colorScheme: 'light',
    trace: 'retain-on-failure',
    launchOptions,
  },
  projects: [
    {
      name: 'desktop',
      use: { browserName: 'chromium', viewport: { width: 1366, height: 900 } },
      grepInvert: /@j13/,
    },
    {
      name: 'phone',
      use: { browserName: 'chromium', ...devices['Pixel 7'] },
      grepInvert: /@j13|@desktop-only/,
    },
    {
      // J13 only (added later): older small phone on fast 3G with a slowed CPU.
      name: 'slow-phone',
      use: {
        browserName: 'chromium',
        ...devices['Pixel 7'],
        viewport: { width: 360, height: 640 },
      },
      grep: /@j13/,
    },
  ],
})

/* eslint-disable react-hooks/rules-of-hooks -- Playwright fixtures call `use`, which is not a React hook */
import fs from 'node:fs'
import path from 'node:path'
import { test as base, expect, type Page, type TestInfo } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import {
  GOOGLE_MAPS_PATTERN,
  IS_STAGING,
  ORIGIN,
  OSM_TILE_CAP,
  OSM_TILE_PATTERN,
  OUTPUT_DIR,
} from './env'

export type CheckStatus = 'pass' | 'fail' | 'skip' | 'known'
export interface CheckRecord {
  journey: string
  test: string
  project: string
  check: string
  status: CheckStatus
  expected?: unknown
  actual?: unknown
  url?: string
  screenshot?: string
  /** True when the check depends on an endpoint that is specified but may not be deployed yet. */
  pendingSpec?: boolean
}
export interface RunMeta {
  googleRequests: number
  otpSendCalls: number
  osmTileRequests: number
  consoleErrors: string[]
  pageErrors: string[]
  serverErrors: string[]
  failedOwnRequests: string[]
}
export interface CheckDetail {
  expected?: unknown
  actual?: unknown
  url?: string
  screenshot?: string
  pendingSpec?: boolean
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60)
const show = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v))?.slice(0, 300)

/** Records every check (pass or fail) for results.json and fails the test softly on a failed one. */
export class Journey {
  readonly records: CheckRecord[] = []
  readonly journeyId: string
  private seq = 0
  lastShot?: string
  /** Console errors a test causes on purpose (for example a stubbed 404). */
  readonly allowedConsole: RegExp[] = []
  allowConsole(re: RegExp) {
    this.allowedConsole.push(re)
  }
  constructor(readonly info: TestInfo) {
    const m = path.basename(info.file).match(/^j(\d+)/i)
    this.journeyId = m ? `J${Number(m[1])}` : 'J?'
  }
  get project() {
    return this.info.project.name
  }
  get isPhone() {
    return this.project === 'phone' || this.project === 'slow-phone'
  }

  check(name: string, ok: boolean, d: CheckDetail = {}) {
    this.records.push({
      journey: this.journeyId,
      test: this.info.title,
      project: this.project,
      check: name,
      status: ok ? 'pass' : 'fail',
      expected: d.expected,
      actual: d.actual,
      url: d.url,
      screenshot: d.screenshot ?? this.lastShot,
      pendingSpec: d.pendingSpec,
    })
    const msg = `${d.pendingSpec ? '[pending-spec] ' : ''}${name} | expected: ${show(d.expected)} | actual: ${show(d.actual)} | ${d.url ?? ''}`
    expect.soft(ok, msg).toBe(true)
  }
  /** Compare a value with the one the record says it must be. */
  equal(name: string, actual: unknown, expected: unknown, d: CheckDetail = {}) {
    this.check(name, JSON.stringify(actual) === JSON.stringify(expected), {
      ...d,
      expected,
      actual,
    })
  }
  /** A skip-status record. `reason` is usually text; information-only values (e.g. a grade) go here too. */
  skip(name: string, reason: unknown, url?: string) {
    this.records.push({
      journey: this.journeyId,
      test: this.info.title,
      project: this.project,
      check: name,
      status: 'skip',
      actual: reason,
      url,
    })
  }

  /** Screenshot of the current step, named by journey, project and sequence. */
  async shot(page: Page, label: string): Promise<string> {
    const dir = path.join(OUTPUT_DIR, 'screenshots', this.journeyId, this.project)
    fs.mkdirSync(dir, { recursive: true })
    const file = path.join(
      dir,
      `${slug(this.info.title)}-${String(++this.seq).padStart(2, '0')}-${slug(label)}.jpg`
    )
    try {
      // Let drawers, dialogs and fades finish: persona reviewers judge these images, and a
      // half-open drawer once read as a layout bug (first persona pass, 2026-12-09).
      await page
        .waitForFunction(
          () => document.getAnimations().every((a) => a.playState !== 'running'),
          undefined,
          { timeout: 2000 }
        )
        .catch(() => undefined)
      await page.screenshot({
        path: file,
        type: 'jpeg',
        quality: 70,
        scale: 'css',
        timeout: 10_000,
      })
      this.lastShot = file
    } catch {
      /* a screenshot never fails a journey */
    }
    return file
  }

  /** Page-level checks run on every page a journey visits: sideways scroll and axe. */
  async pageChecks(page: Page, label: string, opts: { axe?: boolean } = {}) {
    const url = page.url()
    const w = await page.evaluate(() => ({
      inner: window.innerWidth,
      scroll: document.documentElement.scrollWidth,
    }))
    this.check(`no sideways scrolling (${label})`, w.scroll <= w.inner + 1, {
      expected: `scrollWidth <= ${w.inner}`,
      actual: w.scroll,
      url,
    })
    if (opts.axe !== false) {
      try {
        const result = await new AxeBuilder({ page }).analyze()
        const bad = result.violations.filter(
          (v) => v.impact === 'serious' || v.impact === 'critical'
        )
        this.check(`no serious or critical axe violations (${label})`, bad.length === 0, {
          expected: 'none',
          actual: bad.map(
            (v) => `${v.id}[${v.impact}] x${v.nodes.length}: ${v.nodes[0]?.target?.join(' ')}`
          ),
          url,
        })
      } catch (e) {
        this.skip(`axe scan (${label})`, String(e).slice(0, 200), url)
      }
    }
  }
}

interface Fixtures {
  journey: Journey
  guard: RunMeta
}

/** Plain-HTTP tests (J15) use only the check recorder, no browser. */
export const apiTest = base.extend<{ journey: Journey }>({
  journey: async ({}, use, info) => {
    const journey = new Journey(info)
    await use(journey)
    await info.attach('journey-checks', {
      body: JSON.stringify(journey.records),
      contentType: 'application/json',
    })
  },
})

export const test = base.extend<Fixtures>({
  context: async ({ context }, use) => {
    await context.addInitScript(() => {
      // Global Privacy Control: the journeys never opt in to analytics.
      Object.defineProperty(navigator, 'globalPrivacyControl', { value: true, configurable: true })
    })
    await use(context)
  },

  guard: [
    async ({ context }, use) => {
      const meta: RunMeta = {
        googleRequests: 0,
        otpSendCalls: 0,
        osmTileRequests: 0,
        consoleErrors: [],
        pageErrors: [],
        serverErrors: [],
        failedOwnRequests: [],
      }
      const googleUrls: string[] = []

      // Anything that bills is aborted and counted. The count must stay at zero.
      await context.route(GOOGLE_MAPS_PATTERN, (route) => {
        meta.googleRequests++
        googleUrls.push(route.request().url().slice(0, 120))
        return route.abort()
      })
      // Paid SMS: never let a verification-code request through.
      await context.route('**/api/auth/otp/send', (route) => {
        meta.otpSendCalls++
        return route.fulfill({
          status: 418,
          contentType: 'application/json',
          body: '{"error":"blocked by journey suite"}',
        })
      })
      // The county shapes (9 MB) are served from the checkout's own copy: the app rate-limits /data/
      // per client (60/min) and a whole suite shares one address. A real 429 is noted in the report.
      const counties = path.join(process.cwd(), 'public', 'data', 'us-counties.geojson')
      if (fs.existsSync(counties)) {
        await context.route('**/data/us-counties.geojson', (route) =>
          route.fulfill({
            status: 200,
            contentType: 'application/geo+json',
            body: fs.readFileSync(counties),
          })
        )
      }
      // ipapi.co allowance: a fixed "no location" answer.
      await context.route('**/api/location/ip', (route) =>
        route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            country: 'United States',
            ip: '203.0.113.1',
            isDefaultLocation: true,
          }),
        })
      )

      context.on('page', (page) => {
        page.on('console', (m) => {
          if (m.type() !== 'error') return
          const url = m.location().url || ''
          // A tile that fails to download is not an app error; the app's own failures are.
          if (OSM_TILE_PATTERN.test(url)) return
          // NextAuth logs this when the browser cancels its session check because the visitor
          // navigated (Back) mid-request; nothing failed for the visitor.
          if (/\[next-auth\]\[error\]\[CLIENT_FETCH_ERROR\][\s\S]*Failed to fetch/.test(m.text()))
            return
          meta.consoleErrors.push(`${m.text().slice(0, 200)} @ ${url.slice(0, 100)}`)
        })
        page.on('pageerror', (e) => meta.pageErrors.push(String(e).slice(0, 300)))
        page.on('request', (r) => {
          if (OSM_TILE_PATTERN.test(r.url())) meta.osmTileRequests++
        })
        page.on('response', (r) => {
          if (r.url().startsWith(ORIGIN) && r.status() >= 500)
            meta.serverErrors.push(`${r.status()} ${r.url().slice(0, 150)}`)
        })
        page.on('requestfailed', (r) => {
          if (r.url().startsWith(ORIGIN) && !/aborted|cancel/i.test(r.failure()?.errorText || '')) {
            meta.failedOwnRequests.push(`${r.failure()?.errorText} ${r.url().slice(0, 150)}`)
          }
        })
      })

      await use(meta)
    },
    { auto: true },
  ],

  journey: async ({ guard }, use, info) => {
    const journey = new Journey(info)
    // @writes tests run on staging only; production runs are read-only.
    info.skip(info.tags.includes('@writes') && !IS_STAGING, 'writes are staging only')
    await use(journey)

    // Rules that apply to every test, every run.
    journey.check('zero requests to Google Maps (they bill)', guard.googleRequests === 0, {
      expected: 0,
      actual: guard.googleRequests,
    })
    journey.check('/api/auth/otp/send never called (paid SMS)', guard.otpSendCalls === 0, {
      expected: 0,
      actual: guard.otpSendCalls,
    })
    const unexpected = guard.consoleErrors.filter(
      (e) => !journey.allowedConsole.some((re) => re.test(e))
    )
    journey.check('no console errors', unexpected.length === 0, {
      expected: 'none',
      actual: unexpected.slice(0, 5),
    })
    journey.check('no page errors', guard.pageErrors.length === 0, {
      expected: 'none',
      actual: guard.pageErrors.slice(0, 5),
    })
    journey.check('no 5xx responses from the site', guard.serverErrors.length === 0, {
      expected: 'none',
      actual: guard.serverErrors.slice(0, 5),
    })
    journey.check('no failed requests to the site', guard.failedOwnRequests.length === 0, {
      expected: 'none',
      actual: guard.failedOwnRequests.slice(0, 5),
    })
    journey.check(
      `OpenStreetMap tile requests within cap (${OSM_TILE_CAP})`,
      guard.osmTileRequests <= OSM_TILE_CAP,
      { expected: `<= ${OSM_TILE_CAP}`, actual: guard.osmTileRequests }
    )
    await info.attach('journey-meta', {
      body: JSON.stringify(guard),
      contentType: 'application/json',
    })
    await info.attach('journey-checks', {
      body: JSON.stringify(journey.records),
      contentType: 'application/json',
    })
  },
})

export { expect }

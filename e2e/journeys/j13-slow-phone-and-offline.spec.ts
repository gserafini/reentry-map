import type { Page, BrowserContext } from '@playwright/test'
import { test, expect } from './lib/fixtures'
import { readCards } from './lib/contracts'
import { resourcesByNames } from './lib/db'
import { IS_STAGING } from './lib/env'
import { golden } from './lib/golden'
import { benicia, digits, listingPath } from './lib/urls'

/**
 * J13. Slow phone and offline (P1). Runs only in the slow-phone project (360x640): fast 3G
 * (150 ms latency, 200000 B/s down, 94000 B/s up) and a 4x CPU slowdown, set through CDP.
 * Budgets: load within 4 s, largest content within 2.5 s, at most 600 KB transferred.
 * Offline: the service worker is registered only in production, so that step runs only there.
 */
const BUDGET = { loadMs: 4000, lcpMs: 2500, bytes: 600 * 1024 }

async function slowDown(page: Page, context: BrowserContext) {
  const cdp = await context.newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 150,
    downloadThroughput: 200000,
    uploadThroughput: 94000,
  })
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  const counter = { bytes: 0 }
  cdp.on('Network.loadingFinished', (e: { encodedDataLength: number }) => {
    counter.bytes += e.encodedDataLength
  })
  return counter
}

async function measure(page: Page, path: string, counter: { bytes: number }) {
  counter.bytes = 0
  await page.goto(path, { waitUntil: 'load', timeout: 60_000 })
  await page.waitForTimeout(1500) // late content and the final largest-paint candidate
  const m = await page.evaluate(() => {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming
    return new Promise<{ loadMs: number; lcpMs: number | null }>((resolve) => {
      // Largest Contentful Paint is only exposed through an observer (buffered = already happened).
      const seen: number[] = []
      const po = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) seen.push(e.startTime)
      })
      po.observe({ type: 'largest-contentful-paint', buffered: true })
      setTimeout(() => {
        po.disconnect()
        resolve({
          loadMs: Math.round(nav.loadEventEnd),
          lcpMs: seen.length ? Math.round(seen[seen.length - 1]) : null,
        })
      }, 300)
    })
  })
  return { ...m, bytes: counter.bytes }
}

const kb = (n: number) => `${Math.round(n / 1024)} KB`

test.describe('J13 speed budgets on a slow phone @j13', () => {
  const pages: [string, () => string][] = [
    ['home page', () => '/'],
    ['Benicia results page', () => benicia()],
    ['a listing', () => listingPath(golden().physicalHours!)],
  ]
  for (const [label, path] of pages) {
    test(`J13 ${label} meets the budget @j13`, async ({ page, context, journey: j }) => {
      const counter = await slowDown(page, context)
      const m = await measure(page, path(), counter)
      await j.shot(page, label)
      j.check(`${label}: loads within ${BUDGET.loadMs / 1000} s`, m.loadMs <= BUDGET.loadMs, {
        expected: `<= ${BUDGET.loadMs} ms`,
        actual: `${m.loadMs} ms`,
        url: page.url(),
      })
      j.check(
        `${label}: largest content within ${BUDGET.lcpMs / 1000} s`,
        m.lcpMs !== null && m.lcpMs <= BUDGET.lcpMs,
        {
          expected: `<= ${BUDGET.lcpMs} ms`,
          actual: m.lcpMs === null ? 'no LCP entry' : `${m.lcpMs} ms`,
          url: page.url(),
        }
      )
      j.check(`${label}: transfers at most 600 KB`, m.bytes <= BUDGET.bytes, {
        expected: `<= ${kb(BUDGET.bytes)}`,
        actual: kb(m.bytes),
        url: page.url(),
      })
      // The measured values, kept in each check's record for the report.
      j.skip(
        `${label}: measured`,
        { loadMs: m.loadMs, lcpMs: m.lcpMs, transferKB: Math.round(m.bytes / 1024) },
        page.url()
      )
    })
  }
})

test('J13 save two listings, go offline, reload: the offline page lists the saved contacts @j13', async ({
  page,
  context,
  journey: j,
}) => {
  if (IS_STAGING) {
    j.skip(
      'offline page after saving two listings',
      'the service worker is registered only in production; this step runs only when the base URL is production',
      page.url()
    )
    return
  }
  await page.goto(benicia())
  await expect(page.getByTestId('resource-card').first()).toBeVisible({ timeout: 30_000 })
  // Wait for the service worker to install and take control (it caches /offline.html).
  const ready = await page.evaluate(async () => {
    if (!('serviceWorker' in navigator)) return 'no serviceWorker support'
    const reg = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((r) => setTimeout(() => r(null), 15_000)),
    ])
    return reg ? 'ready' : 'not ready within 15 s'
  })
  j.equal('the service worker is registered and ready', ready, 'ready', { url: page.url() })
  await page.reload()
  await expect(page.getByTestId('resource-card').first()).toBeVisible({ timeout: 30_000 })
  const cards = (await readCards(page)).filter((c) => c.callHref).slice(0, 2)
  const names = cards.map((c) => c.name)
  const recs = names.map((n) => resourcesByNames([n])[0])
  for (const name of names) {
    await page
      .getByTestId('resource-card')
      .filter({ has: page.getByRole('heading', { level: 2, name, exact: true }) })
      .first()
      .getByRole('button', { name: 'Add to favorites' })
      .click()
    await page.waitForTimeout(400)
  }
  await page.waitForTimeout(800)

  await context.setOffline(true)
  try {
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 20_000 }).catch(() => undefined)
    await page.waitForTimeout(1500)
    const body = await page.locator('body').innerText()
    await j.shot(page, 'offline-page')
    j.check('the offline page appears instead of a browser error', /Saved contacts/.test(body), {
      expected: '"Saved contacts"',
      actual: body.slice(0, 160),
      url: page.url(),
    })
    j.check(
      'it lists both saved contacts by name',
      names.every((n) => body.includes(n)),
      {
        expected: names,
        actual: body.slice(0, 300),
        url: page.url(),
      }
    )
    const tels = await page
      .locator('a[href^="tel:"]')
      .evaluateAll((a) => a.map((x) => x.getAttribute('href') || ''))
    j.check(
      'each saved contact has a working tel: link',
      recs.every((r) => tels.some((t) => digits(t.replace('tel:', '')) === digits(r.phone || '#'))),
      { expected: recs.map((r) => r.phone), actual: tels, url: page.url() }
    )
  } finally {
    await context.setOffline(false)
  }
})

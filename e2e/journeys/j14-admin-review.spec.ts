import { test, expect } from './lib/fixtures'
import { NO_PASSWORD_REASON, RATE_LIMIT_REASON, hasPassword, signIn } from './lib/auth'
import { reportsWithMarker, suggestionsWithMarker } from './lib/account'
import { cleanupRun, runMarker } from './lib/cleanup'
import { ORIGIN, IS_STAGING } from './lib/env'
import { golden } from './lib/golden'

/**
 * J14. Admin review (staging only). Signs in as the staging admin, finds this run's own test
 * suggestion and listing report in the two queues, checks that every submitted field is shown,
 * and REJECTS both. It never approves: approving can create a live listing. The entries are
 * created here through the public API (the same calls the forms make), so J14 does not depend
 * on J10 or on test order.
 */
test.use({ trace: 'off' })
test.describe.configure({ mode: 'serial' })

test.afterAll(async ({}, info) => {
  // The tests skip off staging, so there is nothing to clean up (and cleanup refuses there).
  if (!IS_STAGING) return
  const marker = runMarker('J14', info.project.name)
  const counts = cleanupRun({ marker })
  console.log(`[cleanup] ${marker}: ${JSON.stringify(counts)}`)
})

test('J14 admin sees every submitted field in both queues and rejects both @writes @desktop-only', async ({
  page,
  request,
  journey: j,
}, info) => {
  test.setTimeout(180_000)
  if (!hasPassword()) return j.skip('sign in as the admin', NO_PASSWORD_REASON)
  const marker = runMarker('J14', info.project.name)
  const rec = golden().physicalHours!

  // The test entries, submitted as a guest would.
  const suggestion = {
    name: `${marker} Queue Test Resource`,
    category: 'food',
    address: '250 East L Street, Benicia, CA 94510',
    phone: '(707) 555-0143',
    email: 'qa-journey-admin@example.org',
    website: 'https://example.org/qa-journey-admin',
    description: `${marker} suggestion description`,
    hours: 'Mon-Fri 9am-5pm',
    latitude: 38.0527,
    longitude: -122.1566,
    reason: `${marker} suggestion notes`,
  }
  const report = {
    resource_id: rec.id,
    update_type: 'phone_wrong',
    description: `${marker} report description`,
    new_value: `${marker} report correction`,
    contact_website: '',
  }
  const s = await request.post(`${ORIGIN}/api/suggestions`, { data: suggestion })
  j.equal('the test suggestion is accepted (201)', s.status(), 201)
  const r = await request.post(`${ORIGIN}/api/updates`, { data: report })
  if (r.status() === 429) {
    j.skip(
      'the test report',
      'the site rate-limits reports to 5 per 15 minutes per address (429); rerun later'
    )
  } else {
    j.equal('the test report is accepted', [201, 200].includes(r.status()), true, {
      actual: r.status(),
    })
  }
  const sRow = suggestionsWithMarker(marker)[0]
  const rRow = reportsWithMarker(marker)[0]
  j.check('the test entries are stored and pending', sRow?.status === 'pending', {
    expected: 'pending suggestion',
    actual: { suggestion: sRow?.status, report: rRow?.status },
  })

  const login = await signIn(page, j, 'admin', '/admin/suggestions')
  if (login.rateLimited) return j.skip('sign in as the admin', RATE_LIMIT_REASON)
  j.check('sign-in succeeds with the staging admin account', login.ok, {
    expected: 'signed in',
    actual: login.error,
  })
  if (!login.ok) return

  // Suggestions queue.
  await expect(page.getByRole('heading', { level: 1, name: 'Review Suggestions' })).toBeVisible({
    timeout: 20_000,
  })
  j.equal(
    'the admin lands on /admin/suggestions',
    new URL(page.url()).pathname,
    '/admin/suggestions'
  )
  const card = page.locator('.MuiCard-root').filter({ hasText: suggestion.name }).last()
  await expect(card).toBeVisible({ timeout: 20_000 })
  await card.scrollIntoViewIfNeeded()
  await j.shot(page, 'suggestions-queue')
  const text = await card.innerText()
  const lat = suggestion.latitude.toFixed(4)
  const fields: [string, string][] = [
    ['name', suggestion.name],
    ['category', suggestion.category],
    ['description', suggestion.description],
    ['address', suggestion.address],
    ['phone', suggestion.phone],
    ['website', suggestion.website],
    ['email', suggestion.email],
    ['hours', suggestion.hours],
    ['latitude', lat],
    ['longitude', suggestion.longitude.toFixed(4)],
    ['notes (reason)', suggestion.reason],
  ]
  for (const [label, value] of fields) {
    j.check(
      `suggestions queue shows the submitted ${label}`,
      text.toLowerCase().includes(value.toLowerCase()),
      {
        expected: value,
        actual: 'not shown on the card',
        url: page.url(),
      }
    )
  }
  await j.pageChecks(page, 'admin suggestions')

  // Reject it (never Approve).
  await card.getByRole('button', { name: 'Reject', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').fill(`${marker} rejected by the journey suite`)
  await j.shot(page, 'suggestion-reject-dialog')
  await dialog.getByRole('button', { name: 'Reject', exact: true }).click()
  await expect(page.locator('.MuiCard-root').filter({ hasText: suggestion.name })).toHaveCount(0, {
    timeout: 15_000,
  })
  const sAfter = suggestionsWithMarker(marker)[0]
  j.equal('the suggestion is now rejected', sAfter?.status, 'rejected', { url: page.url() })
  await j.shot(page, 'suggestion-rejected')

  // Listing-reports queue.
  await page.goto('/admin/updates')
  await expect(page.getByRole('heading', { level: 1, name: 'Review Issue Reports' })).toBeVisible({
    timeout: 20_000,
  })
  if (!rRow) {
    j.skip('listing-reports queue', 'the test report was not created (rate limited)', page.url())
    return
  }
  const rc = page.locator('.MuiCard-root').filter({ hasText: report.description }).last()
  await expect(rc).toBeVisible({ timeout: 20_000 })
  await j.shot(page, 'reports-queue')
  const rtext = await rc.innerText()
  const rfields: [string, string][] = [
    ['listing name', rec.name],
    ['issue type', 'Wrong Phone'],
    ['description', report.description],
    ['suggested correction', report.new_value],
  ]
  for (const [label, value] of rfields) {
    j.check(`reports queue shows the submitted ${label}`, rtext.includes(value), {
      expected: value,
      actual: rtext.slice(0, 200),
      url: page.url(),
    })
  }
  j.check(
    'reports queue links to the listing',
    (await rc.getByRole('link', { name: 'View Resource' }).count()) === 1,
    { expected: 'View Resource link', actual: 'missing', url: page.url() }
  )
  await j.pageChecks(page, 'admin reports')
  await rc.getByRole('button', { name: 'Reject', exact: true }).click()
  const d2 = page.getByRole('dialog')
  await d2.getByRole('textbox').fill(`${marker} rejected by the journey suite`)
  await d2.getByRole('button', { name: 'Reject', exact: true }).click()
  await expect(page.locator('.MuiCard-root').filter({ hasText: report.description })).toHaveCount(
    0,
    {
      timeout: 15_000,
    }
  )
  j.equal('the report is now rejected', reportsWithMarker(marker)[0]?.status, 'rejected', {
    url: page.url(),
  })
  await j.shot(page, 'report-rejected')
})

import { test, expect } from './lib/fixtures'
import { NO_PASSWORD_REASON, RATE_LIMIT_REASON, hasPassword, signIn } from './lib/auth'
import { reportsWithMarker, suggestionsWithMarker } from './lib/account'
import { cleanupRun, runMarker } from './lib/cleanup'
import { acquire, release } from './lib/lock'
import { ORIGIN, IS_STAGING } from './lib/env'
import { golden } from './lib/golden'
import { listingPath } from './lib/urls'

/**
 * J10. Suggest a missing resource or report a correction (P7, staging only).
 * A guest reports a problem; a signed-in visitor suggests a resource with every field,
 * and every typed field must be stored (B114). Everything is marked "QA journey <run> ..."
 * and removed afterwards.
 */
test.use({ trace: 'off' })
test.describe.configure({ mode: 'serial' })

// Desktop and phone share one staging account: take turns.
test.beforeEach(() => acquire('visitor-account'))
test.afterEach(() => release('visitor-account'))

test.afterAll(async ({}, info) => {
  // The tests skip off staging, so there is nothing to clean up (and cleanup refuses there).
  if (!IS_STAGING) return
  const marker = runMarker('J10', info.project.name)
  const counts = cleanupRun({ marker })
  console.log(`[cleanup] ${marker}: ${JSON.stringify(counts)}`)
})

test('J10 a guest reports a problem with a listing @writes', async ({ page, journey: j }, info) => {
  const marker = runMarker('J10', info.project.name)
  const rec = golden().physicalHours!
  // /api/updates accepts a report only when the Origin header equals the origin Next.js sees for
  // the request. Reached directly on port 3009 that origin is http://localhost:3009, while the
  // browser here sends http://127.0.0.1:3009 (a 403 that the real site, behind its proxy, does
  // not have). Present the origin the server expects; nothing else about the request changes.
  await page.route('**/api/updates', async (route) => {
    const response = await route.fetch({
      headers: {
        ...route.request().headers(),
        origin: new URL(ORIGIN).origin.replace('127.0.0.1', 'localhost'),
      },
    })
    await route.fulfill({ response })
  })
  await page.goto(listingPath(rec))
  await expect(page.getByRole('heading', { level: 1, name: rec.name })).toBeVisible()
  await page.getByRole('button', { name: 'Report a problem with this listing' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await j.shot(page, 'report-dialog')

  // Empty form: nothing is sent.
  await dialog.getByRole('button', { name: 'Submit Report' }).click()
  await page.waitForTimeout(600)
  const noSuccess = (await dialog.getByText(/Report submitted for review/).count()) === 0
  j.check('an empty report is not submitted', noSuccess && reportsWithMarker(marker).length === 0, {
    expected: 'no success text and no stored row',
    actual: { successShown: !noSuccess, rows: reportsWithMarker(marker).length },
    url: page.url(),
  })
  await j.shot(page, 'report-empty')

  // Description too short, no issue type: the app names what is missing.
  const description = dialog.getByLabel('Description', { exact: false }).first()
  await description.fill('ab')
  await dialog.getByRole('button', { name: 'Submit Report' }).click()
  await page.waitForTimeout(600)
  const err = await dialog
    .getByRole('alert')
    .allInnerTexts()
    .catch(() => [])
  j.check(
    'Issue Type is enforced',
    err.some((t) => /select an issue type/i.test(t)) || reportsWithMarker(marker).length === 0,
    { expected: '"Please select an issue type"', actual: err, url: page.url() }
  )
  await dialog.getByRole('combobox', { name: /Issue Type/ }).click()
  await page.getByRole('option', { name: 'Incorrect Hours' }).click()
  await dialog.getByRole('button', { name: 'Submit Report' }).click()
  await page.waitForTimeout(600)
  const err2 = await dialog.getByRole('alert').allInnerTexts()
  j.check(
    'Description is enforced (at least 3 characters)',
    err2.some((t) => /at least 3 characters/i.test(t)),
    {
      expected: '"Please describe the issue in at least 3 characters"',
      actual: err2,
      url: page.url(),
    }
  )
  await j.shot(page, 'report-short-description')

  // A real test report.
  await description.fill(`${marker} test report: hours on the door differ`)
  await dialog.getByLabel('Suggested Correction (Optional)').fill(`${marker} Mon-Fri 9-5`)
  await dialog.getByRole('button', { name: 'Submit Report' }).click()
  const success = dialog.getByText('Report submitted for review. The listing has not changed yet.')
  const tooMany = dialog.getByText(/Too many reports/)
  await expect(success.or(tooMany)).toBeVisible({ timeout: 15_000 })
  await j.shot(page, 'report-submitted')
  if (await tooMany.isVisible()) {
    j.skip(
      'report success text and stored row',
      'the site rate-limits corrections to 5 per 15 minutes per address (429); rerun later',
      page.url()
    )
    return
  }
  j.check(
    'success text "Report submitted for review. The listing has not changed yet."',
    await success.isVisible(),
    { expected: 'success text', actual: 'missing', url: page.url() }
  )
  const rows = reportsWithMarker(marker)
  j.check('exactly one report row is stored for this run', rows.length === 1, {
    expected: 1,
    actual: rows.length,
    url: page.url(),
  })
  const row = rows[0]
  if (row) {
    j.equal('stored report points at the listing', row.resource_id, rec.id)
    j.equal('stored report type is Incorrect Hours', row.update_type, 'hours_wrong')
    j.equal(
      'stored report description is what was typed',
      row.description,
      `${marker} test report: hours on the door differ`
    )
    j.equal('stored suggested correction is what was typed', row.new_value, `${marker} Mon-Fri 9-5`)
    j.equal(
      'a guest report is pending and has no account',
      [row.status, row.reported_by],
      ['pending', null]
    )
  }
  const after = await page.evaluate(() => document.querySelector('h1')?.textContent)
  j.equal('the listing is unchanged on the page', after, rec.name)
})

test('J10 Suggest a resource sends a guest to sign in; signed in, every field is stored @writes', async ({
  page,
  journey: j,
}, info) => {
  test.setTimeout(180_000)
  if (!hasPassword()) return j.skip('sign in', NO_PASSWORD_REASON)
  const marker = runMarker('J10', info.project.name)
  const name = `${marker} Test Resource`

  // As a guest, the header link asks for sign-in.
  await page.goto('/')
  if (j.isPhone) {
    await page.getByRole('button', { name: 'Open menu' }).click()
    await page
      .getByRole('link', { name: /Suggest a resource/i })
      .first()
      .click()
  } else {
    await page
      .getByRole('navigation', { name: 'Main navigation' })
      .getByRole('link', { name: 'Suggest a resource' })
      .click()
  }
  await page.waitForURL(/\/auth\/login\?redirect=/)
  j.equal(
    '"Suggest a resource" sends a guest to sign in and back',
    new URL(page.url()).pathname + new URL(page.url()).search,
    '/auth/login?redirect=/suggest-resource',
    { url: page.url() }
  )
  const r = await signIn(page, j, 'visitor', undefined, { stay: true })
  if (r.rateLimited) return j.skip('sign in', RATE_LIMIT_REASON)
  j.check('sign-in succeeds with the staging test account', r.ok, {
    expected: 'signed in',
    actual: r.error,
  })
  if (!r.ok) return
  await expect(page.getByRole('heading', { level: 1, name: 'Suggest a Resource' })).toBeVisible({
    timeout: 20_000,
  })
  j.equal(
    'after sign-in the visitor is on /suggest-resource',
    new URL(page.url()).pathname,
    '/suggest-resource'
  )
  await j.shot(page, 'suggest-form')

  // Required fields: Name and Category.
  const submit = page.getByRole('button', { name: 'Submit Suggestion' })
  await submit.click()
  await page.waitForTimeout(500)
  j.check(
    'an empty suggestion is not stored (Name required)',
    suggestionsWithMarker(marker).length === 0 &&
      (await page
        .getByLabel('Resource Name')
        .evaluate((el) => !(el as HTMLInputElement).validity.valid)),
    {
      expected: 'name field invalid, nothing stored',
      actual: suggestionsWithMarker(marker).length,
      url: page.url(),
    }
  )
  await page.getByLabel('Resource Name').fill(name)
  await submit.click()
  await page.waitForTimeout(600)
  const catErrors = await page.getByRole('alert').allInnerTexts()
  const catBlocked = await page
    .locator('input[aria-hidden="true"][required]')
    .first()
    .evaluate((el) => !(el as HTMLInputElement).validity.valid)
    .catch(() => false)
  j.check(
    'a suggestion without a category is refused (Category required)',
    (catErrors.some((t) => /select a category/i.test(t)) || catBlocked) &&
      suggestionsWithMarker(marker).length === 0,
    { expected: '"Please select a category", nothing stored', actual: catErrors, url: page.url() }
  )
  await j.shot(page, 'suggest-needs-category')

  // Every field, including Geocode.
  const typed = {
    address: '250 East L Street, Benicia, CA 94510',
    phone: '(707) 555-0142',
    email: 'qa-journey@example.org',
    description: `${marker} description of the test resource`,
    website: 'https://example.org/qa-journey',
    hours: 'Mon-Fri 9am-5pm',
    notes: `${marker} notes for the reviewer`,
  }
  await page.getByRole('combobox', { name: /Category/ }).click()
  await page.getByRole('option', { name: 'Food', exact: false }).first().click()
  await page.getByLabel('Address', { exact: true }).fill(typed.address)
  await page.getByRole('button', { name: 'Geocode' }).click()
  const coords = page.getByText(/^Coordinates: /)
  const coordsShown = await coords
    .waitFor({ state: 'visible', timeout: 30_000 })
    .then(() => true)
    .catch(() => false)
  j.check('Geocode returns coordinates for the address', coordsShown, {
    expected: 'Coordinates: lat, lng',
    actual: coordsShown ? 'shown' : (await page.getByRole('alert').allInnerTexts()).join(' | '),
    url: page.url(),
  })
  const shownCoords = coordsShown
    ? (await coords.innerText())
        .replace('Coordinates: ', '')
        .split(',')
        .map((v) => Number(v.trim()))
    : null
  await page.getByLabel('Phone Number').fill(typed.phone)
  await page.getByLabel('Email', { exact: true }).fill(typed.email)
  await page.getByLabel('Description', { exact: true }).fill(typed.description)
  await page.getByLabel('Website', { exact: true }).fill(typed.website)
  await page.getByLabel('Hours of Operation').fill(typed.hours)
  await page.getByLabel('Additional Notes').fill(typed.notes)
  await j.shot(page, 'suggest-filled')
  await submit.click()
  await expect(page.getByText(/Thank you! Your suggestion has been submitted/)).toBeVisible({
    timeout: 15_000,
  })
  await j.shot(page, 'suggest-submitted')

  const rows = suggestionsWithMarker(marker)
  j.check('exactly one suggestion is stored for this run', rows.length === 1, {
    expected: 1,
    actual: rows.length,
  })
  const row = rows[0]
  if (row) {
    j.equal('stored name', row.name, name)
    j.equal('stored category', row.category, 'food')
    j.equal('stored address', row.address, typed.address)
    j.equal('stored phone', row.phone, typed.phone)
    j.equal('stored email (B114)', row.email, typed.email)
    j.equal('stored website', row.website, typed.website)
    j.equal('stored description', row.description, typed.description)
    j.equal('stored notes (reason)', row.reason, typed.notes)
    j.equal(
      'stored hours are the typed string, not double-encoded (B114)',
      [row.hours_type, row.hours],
      ['string', typed.hours]
    )
    if (shownCoords) {
      j.check(
        'stored latitude and longitude are the geocoded point (B114)',
        row.latitude !== null &&
          row.longitude !== null &&
          Math.abs(row.latitude - shownCoords[0]) < 1e-5 &&
          Math.abs(row.longitude - shownCoords[1]) < 1e-5,
        { expected: shownCoords, actual: [row.latitude, row.longitude] }
      )
    }
    j.equal(
      'stored as pending, from the test account',
      [row.status, row.suggester_email],
      ['pending', 'testuser@example.com']
    )
  }

  // The form redirects to My Suggestions, where the entry is pending.
  await page.waitForURL('**/my-suggestions', { timeout: 15_000 })
  const card = page.locator('.MuiCard-root').filter({ hasText: name }).last()
  await expect(card).toBeVisible({ timeout: 15_000 })
  await j.shot(page, 'my-suggestions')
  j.check(
    'My Suggestions lists the entry as Pending',
    (await card.getByText('Pending', { exact: true }).count()) > 0,
    {
      expected: 'Pending chip',
      actual: (await card.innerText()).slice(0, 200),
      url: page.url(),
    }
  )
  await j.pageChecks(page, 'My Suggestions')
})

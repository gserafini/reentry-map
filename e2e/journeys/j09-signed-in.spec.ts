import { test, expect } from './lib/fixtures'
import { IS_STAGING } from './lib/env'
import { NO_PASSWORD_REASON, RATE_LIMIT_REASON, hasPassword, signIn } from './lib/auth'
import { accountCounts, favoriteIds, freshListings, ratingOf, reviewOf } from './lib/account'
import { cleanupRun, runMarker } from './lib/cleanup'
import { acquire, release } from './lib/lock'
import { listingPath } from './lib/urls'

/**
 * J9. Signed-in visitor (P8, staging only). Signs in with the private staging test account,
 * saves to the account list, rates and reviews a listing, checks Profile, signs out.
 * Phone sign-in is never used. Sign-in tests keep tracing off (a trace would record the password).
 */
test.use({ trace: 'off' })
test.describe.configure({ mode: 'serial' })

// Desktop and phone share one staging account: take turns.
test.beforeEach(() => acquire('visitor-account'))
test.afterEach(() => release('visitor-account'))

const touched: string[] = []
test.afterAll(async ({}, info) => {
  // The tests skip off staging, so there is nothing to clean up (and cleanup refuses there).
  if (!IS_STAGING) return
  const marker = runMarker('J9', info.project.name)
  const counts = cleanupRun({ marker, resourceIds: touched })
  console.log(`[cleanup] ${marker}: ${JSON.stringify(counts)}`)
})

test('J9 no Phone tab or code request while SMS sign-in is off (B115)', async ({
  page,
  journey: j,
}) => {
  const flags = page.waitForResponse((r) => r.url().includes('/api/settings?type=flags'))
  await page.goto('/auth/sign-up')
  const body = (await (await flags).json().catch(() => ({}))) as {
    smsAuth?: boolean
    smsProviderConfigured?: boolean
  }
  await page.waitForTimeout(500)
  const smsOn = Boolean(body.smsAuth && body.smsProviderConfigured)
  await j.shot(page, 'sign-up')
  const tabs = await page.getByRole('tab', { name: 'Phone' }).count()
  j.check('sign-up offers a Phone tab only when SMS sign-in is on', tabs > 0 === smsOn, {
    expected: smsOn ? 'Phone tab' : 'no Phone tab (SMS sign-in off)',
    actual: `${tabs} Phone tab(s), flags ${JSON.stringify(body)}`,
    url: page.url(),
  })
  // The sign-in dialog follows the same rule.
  await page.goto('/auth/login')
  await expect(page.getByRole('dialog').getByLabel('Email')).toBeVisible()
  await page.waitForTimeout(500)
  const phoneInDialog = await page
    .getByRole('dialog')
    .getByText(/send verification code|phone number/i)
    .count()
  await j.shot(page, 'sign-in-dialog')
  j.check('sign-in dialog offers no phone sign-in while SMS is off', phoneInDialog > 0 === smsOn, {
    expected: smsOn ? 'phone sign-in' : 'no phone sign-in',
    actual: phoneInDialog,
    url: page.url(),
  })
  // The fixture's own guard fails the test if /api/auth/otp/send was ever called.
})

test('J9 sign in via ?redirect=, save to the account, rate, review, Profile counts, sign out @writes', async ({
  page,
  journey: j,
}, info) => {
  test.setTimeout(180_000)
  if (!hasPassword()) return j.skip('sign in', NO_PASSWORD_REASON)
  const marker = runMarker('J9', info.project.name)
  const [a, b, c] = freshListings(3, info.project.name === 'phone' ? 3 : 0)
  j.check('three listings the test account has not touched exist', Boolean(a && b && c), {
    expected: 3,
    actual: [a, b, c].filter(Boolean).length,
  })
  touched.push(a.id, b.id, c.id)

  // B118: arriving at the sign-in page directly, with ?redirect=/profile, must end on /profile.
  // (The site allows only about five password sign-ins per account per 15 minutes, so the whole
  // account journey uses this one sign-in.)
  const r = await signIn(page, j, 'visitor', '/profile')
  if (r.rateLimited) return j.skip('sign in', RATE_LIMIT_REASON)
  j.check('sign-in succeeds with the staging test account', r.ok, {
    expected: 'signed in',
    actual: r.error,
  })
  if (!r.ok) return
  await expect(page.getByText('Written reviews')).toBeVisible({ timeout: 15_000 })
  j.equal(
    'a direct visit to /auth/login?redirect=/profile lands on /profile (B118)',
    new URL(page.url()).pathname,
    '/profile',
    { url: page.url() }
  )
  await j.shot(page, 'landed-on-profile')
  await page.goto('/favorites')
  await expect(page.getByRole('heading', { level: 1, name: 'Saved resources' })).toBeVisible({
    timeout: 15_000,
  })
  const before = accountCounts()

  // 1. Save two listings to the account.
  for (const rec of [a, b]) {
    await page.goto(listingPath(rec))
    await expect(page.getByRole('heading', { level: 1, name: rec.name })).toBeVisible()
    const heart = page.getByRole('button', { name: 'Add to favorites' }).first()
    await expect(heart).toBeEnabled({ timeout: 10_000 })
    await heart.click()
    await expect(page.getByText('Saved to your account.')).toBeVisible({ timeout: 10_000 })
  }
  await j.shot(page, 'saved-two')
  j.check(
    'the database holds both account favorites',
    [a.id, b.id].every((id) => favoriteIds().includes(id)),
    { expected: [a.id, b.id], actual: favoriteIds() }
  )
  await page.goto('/favorites')
  const account = page.getByRole('heading', { name: 'In your account' }).locator('xpath=..')
  await expect(
    account.getByRole('button', { name: `Remove ${a.name} from saved list` })
  ).toBeVisible({ timeout: 15_000 })
  await j.shot(page, 'in-your-account')
  const listed = await account
    .locator('button[aria-label^="Remove "][aria-label$=" from saved list"]')
    .evaluateAll((els) =>
      els.map((e) =>
        (e.getAttribute('aria-label') || '')
          .replace(/^Remove /, '')
          .replace(/ from saved list$/, '')
      )
    )
  j.check(
    '"In your account" lists the two saved listings',
    listed.includes(a.name) && listed.includes(b.name),
    { expected: [a.name, b.name], actual: listed, url: page.url() }
  )
  await j.pageChecks(page, 'Saved with account list')

  // 2. Rate listing C.
  await page.goto(listingPath(c))
  await expect(page.getByRole('heading', { level: 1, name: c.name })).toBeVisible()
  const rateBox = page
    .getByText('Rate this resource:')
    .locator('xpath=..')
    .locator('.MuiRating-root')
  await expect(rateBox).toBeVisible({ timeout: 15_000 }) // after "Loading..." finishes
  await expect(page.getByText('Loading...')).toHaveCount(0)
  await page.waitForTimeout(800) // the widget remounts once while the session loads
  await rateBox.scrollIntoViewIfNeeded()
  // A visitor clicks (or taps) the fourth star.
  await rateBox.locator('label', { hasText: '4 Stars' }).click()
  await page.mouse.move(2, 2) // the hover text ("Click to rate ...") gives way to "Your rating"
  await page.waitForTimeout(2500)
  const savedByClick = ratingOf(c.id) === 4
  j.check('clicking the fourth star saves a 4-star rating', savedByClick, {
    expected: 'rating 4 stored after the click',
    actual: savedByClick
      ? 4
      : 'nothing stored (the page showed "Click to rate 4 stars" and sent no POST /api/ratings)',
    url: page.url(),
  })
  if (!savedByClick) {
    // Keep the journey going with the keyboard, which does save: reload for a fresh widget,
    // focus the third star and arrow to the fourth.
    await page.reload()
    await expect(rateBox).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText('Loading...')).toHaveCount(0)
    await page.waitForTimeout(800)
    await rateBox.scrollIntoViewIfNeeded()
    await page.mouse.move(2, 2)
    await rateBox.getByRole('radio', { name: '3 Stars' }).focus()
    await page.keyboard.press('ArrowRight')
  }
  await expect(page.getByText('Your rating: 4 stars')).toBeVisible({ timeout: 10_000 })
  await j.shot(page, 'rated')
  j.equal('the rating is stored', ratingOf(c.id), 4, { url: page.url() })

  // 3. Write a review; required fields are enforced.
  await page
    .getByRole('button', { name: /^Write (a )?Review$/ })
    .first()
    .click()
  const form = page.locator('form').filter({ has: page.getByLabel('Your Review') })
  await expect(form).toBeVisible()
  const text = form.getByLabel('Your Review')
  j.equal(
    'the review text is capped at 500 characters',
    await text.getAttribute('maxlength'),
    '500'
  )
  // The form opens with the rating the visitor already gave; clear it to test the rating rule.
  const ratingNow = reviewOf(c.id).length
  j.equal('no review exists before submitting', ratingNow, 0)
  await text.fill(`${marker} review text`)
  // A rating-less submit: the form pre-fills nothing from the page rating, so it must complain.
  const starsInForm = form.locator('.MuiRating-root')
  const checked = await starsInForm.locator('input:checked').count()
  if (checked === 0) {
    await form.getByRole('button', { name: 'Submit Review' }).click()
    await expect(page.getByText('Please provide a rating')).toBeVisible({ timeout: 5_000 })
    await j.shot(page, 'review-needs-rating')
    j.check('a review without a rating is refused ("Please provide a rating")', true, {
      url: page.url(),
    })
  } else {
    j.skip('review without a rating is refused', 'the form already carried a rating', page.url())
  }
  // Empty text: the field is required, so the browser stops the submit before the app sees it.
  await starsInForm.locator('label', { hasText: '5 Stars' }).click()
  await text.fill('')
  await form.getByRole('button', { name: 'Submit Review' }).click()
  const missing = await text.evaluate((el) => (el as HTMLTextAreaElement).validity.valueMissing)
  j.check(
    'a review without text is refused (required field)',
    missing && reviewOf(c.id).length === 0,
    {
      expected: 'valueMissing and no row stored',
      actual: { missing, rows: reviewOf(c.id).length },
      url: page.url(),
    }
  )
  await j.shot(page, 'review-needs-text')

  await text.fill(`${marker} review text`)
  await form.getByLabel('What did you like? (Optional)').fill('Reached by phone')
  await form.getByRole('button', { name: 'Submit Review' }).click()
  await expect(page.getByText('Review submitted successfully!')).toBeVisible({ timeout: 10_000 })
  const reviewLine = page.getByText(`${marker} review text`)
  await expect(reviewLine.first()).toBeVisible({ timeout: 15_000 })
  await j.shot(page, 'review-shown')
  const rows = reviewOf(c.id)
  j.check(
    'the review is stored with its text and rating',
    rows.length === 1 && rows[0].rating === 5,
    {
      expected: '1 row, rating 5',
      actual: rows.map((x) => ({ rating: x.rating, text: x.text })),
      url: page.url(),
    }
  )
  j.check('the review shows on the listing page', (await reviewLine.count()) > 0, {
    expected: 'review text visible',
    actual: 'not shown',
    url: page.url(),
  })

  // 4. Profile counts match the database (B116).
  await page.goto('/profile')
  await expect(page.getByText('Written reviews')).toBeVisible({ timeout: 15_000 })
  await expect(page.getByText('Favorites', { exact: true })).toBeVisible()
  await page.waitForFunction(
    () => ![...document.querySelectorAll('h4')].some((h) => h.textContent?.trim() === '—'),
    null,
    { timeout: 10_000 }
  )
  const shownFav = Number(
    await page
      .getByText('Favorites', { exact: true })
      .locator('xpath=following-sibling::*[1]')
      .innerText()
  )
  const shownRev = Number(
    await page
      .getByText('Reviews', { exact: true })
      .locator('xpath=following-sibling::*[1]')
      .innerText()
  )
  const db = accountCounts()
  await j.shot(page, 'profile')
  j.equal('Profile Favorites count equals the database (B116)', shownFav, db.favorites, {
    url: page.url(),
  })
  j.equal('Profile Reviews count equals the database (B116)', shownRev, db.reviews, {
    url: page.url(),
  })
  j.equal('Profile Favorites grew by the two saves', shownFav, before.favorites + 2, {
    url: page.url(),
  })
  j.equal('Profile Reviews grew by the one review', shownRev, before.reviews + 1, {
    url: page.url(),
  })
  await j.pageChecks(page, 'Profile')

  await page.goto('/my-suggestions')
  await expect(page.getByRole('heading', { level: 1, name: 'My Suggestions' })).toBeVisible({
    timeout: 15_000,
  })
  await j.shot(page, 'my-suggestions')

  // 5. Sign out: the account list is gone.
  await page.goto('/profile')
  await page.getByRole('button', { name: 'Sign Out' }).click()
  await page.waitForTimeout(1500)
  await page.goto('/favorites')
  await expect(page.getByRole('heading', { level: 1, name: 'Saved resources' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Sign in to view your account list' }))
    .toBeVisible({
      timeout: 10_000,
    })
    .catch(() => undefined)
  await j.shot(page, 'signed-out-favorites')
  j.check(
    'after sign-out "In your account" is gone and the sign-in prompt shows',
    (await page.getByRole('heading', { name: 'In your account' }).count()) === 0 &&
      (await page.getByText('Sign in to view your account list').count()) > 0,
    {
      expected: 'no account list, sign-in prompt',
      actual: 'account list still shown',
      url: page.url(),
    }
  )
})

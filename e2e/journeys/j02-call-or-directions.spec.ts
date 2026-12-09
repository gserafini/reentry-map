import { test, expect } from './lib/fixtures'
import { checkListingPage, readCards } from './lib/contracts'
import { golden } from './lib/golden'
import { benicia, digits, listingPath } from './lib/urls'

/** J2. Call or get directions from a listing (P1). */

test.describe('J2 call or directions', () => {
  test('J2 from results: Call link, Details opens the canonical listing', async ({
    page,
    journey: j,
  }) => {
    await page.goto(benicia())
    await expect(page.getByTestId('resource-card').first()).toBeVisible({ timeout: 20_000 })
    const cards = await readCards(page)
    const card = cards.find((c) => c.callHref && c.hasMap)!
    j.check('a card with a phone is on the page', Boolean(card), {
      expected: 'a card with Call',
      actual: cards.length,
      url: page.url(),
    })
    const cardEl = page
      .getByTestId('resource-card')
      .filter({ has: page.getByRole('heading', { level: 2, name: card.name, exact: true }) })
      .first()
    const call = cardEl.getByRole('link', { name: `Call ${card.name}`, exact: true })
    const href = await call.getAttribute('href')
    const box = await call.boundingBox()
    await j.shot(page, 'results-card')
    j.check(
      'Call is a tel: link to the listed number',
      /^tel:/.test(href || '') &&
        digits(href!.replace('tel:', '')) === digits(card.callHref!.replace('tel:', '')),
      { expected: card.callHref, actual: href, url: page.url() }
    )
    j.check('Call is at least 44px tall', (box?.height ?? 0) >= 44, {
      expected: '>= 44',
      actual: box?.height,
      url: page.url(),
    })

    await cardEl.getByRole('link', { name: `View details for ${card.name}`, exact: true }).click()
    await page.waitForURL((u) => u.pathname === card.href)
    j.equal(
      'Details opens the canonical listing address',
      new URL(page.url()).pathname,
      card.href,
      { url: page.url() }
    )
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(card.name)
    await j.shot(page, 'listing')
    const { resourcesByNames } = await import('./lib/db')
    const rec = resourcesByNames([card.name]).find((r) => listingPath(r) === card.href)!
    await checkListingPage(j, page, rec, 'from results')
    await j.pageChecks(page, 'listing')
  })
})

const traits = [
  'physicalHours',
  'physicalNoHours',
  'appointment',
  'reentry',
  'restricted',
  'email',
  'documents',
  'spanish',
] as const

test.describe('J2 listing contract on golden listings', () => {
  for (const trait of traits) {
    test(`J2 listing contract: ${trait}`, async ({ page, journey: j }) => {
      const rec = golden()[trait]
      test.skip(!rec, `no listing with trait ${trait}`)
      const path = listingPath(rec!)
      const res = await page.goto(path)
      j.check('HTTP 200', res?.status() === 200, {
        expected: 200,
        actual: res?.status(),
        url: page.url(),
      })
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await j.shot(page, trait)
      await checkListingPage(j, page, rec!, trait)

      if (j.isPhone && (rec!.description?.length ?? 0) > 260) {
        j.check(
          'long description has "Read more" on a phone',
          (await page.getByRole('button', { name: 'Read more' }).count()) === 1,
          { expected: 'Read more button', actual: 'missing', url: page.url() }
        )
      }
      // Directions target is the reviewed point (the link itself is not opened: that is a Google page).
      const dir = await page
        .locator('aside[aria-label="Contact and location"]')
        .getByRole('link', { name: 'Directions', exact: true })
        .getAttribute('href')
      j.equal(
        'Directions points at the reviewed coordinates',
        dir,
        `https://www.google.com/maps/dir/?api=1&destination=${rec!.latitude},${rec!.longitude}`,
        { url: page.url() }
      )
      // Free interactive map: "Explore map" must not request Google.
      await page
        .locator('section[aria-label="Location map"]')
        .getByRole('button', { name: /explore map/i })
        .click()
      await expect(page.locator('[data-map-engine="leaflet"]').first()).toBeVisible({
        timeout: 15_000,
      })
      await j.shot(page, `${trait}-explore-map`)
      j.check('"Explore map" opens the free map', true, { url: page.url() })
      await j.pageChecks(page, trait, { axe: trait === 'physicalHours' })
    })
  }
})

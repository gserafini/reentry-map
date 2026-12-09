import { test, expect } from './lib/fixtures'
import { checkListingPage } from './lib/contracts'
import { golden } from './lib/golden'
import { listingPath, serviceAreaHeading } from './lib/urls'

/** J7. Services without a street address (P1, P2): regional, hotline, confidential, mobile, online. */

const types = ['regional', 'hotline', 'confidential', 'mobile', 'online'] as const

for (const type of types) {
  test(`J7 ${type} listing`, async ({ page, journey: j }) => {
    const rec = golden()[type]
    test.skip(!rec, `no ${type} listing`)
    const path = listingPath(rec!)
    const res = await page.goto(path)
    j.check('HTTP 200', res?.status() === 200, {
      expected: 200,
      actual: res?.status(),
      url: page.url(),
    })
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await j.shot(page, type)
    await checkListingPage(j, page, rec!, type)

    const html = await page.content()
    const loc = page.locator('section[aria-label="Location map"]')
    const text = (await loc.innerText()).replace(/\s+/g, ' ')
    j.check(
      'no street address and no Directions link',
      (await page.locator('a[href*="google.com/maps/dir"]').count()) === 0 &&
        !(rec!.address && /\d/.test(rec!.address) && text.includes(rec!.address)),
      { expected: 'none', actual: text.slice(0, 200), url: page.url() }
    )
    j.equal(
      'Location card heading matches the type',
      (await loc.locator('h2').first().innerText()).trim(),
      serviceAreaHeading(rec!),
      { url: page.url() }
    )
    j.check(
      'no pin on the static map ("Street map of …" is for physical listings only)',
      (await loc.locator('img[alt^="Street map of"]').count()) === 0,
      {
        expected: 0,
        actual: await loc.locator('img[alt^="Street map of"]').count(),
        url: page.url(),
      }
    )

    const area = rec!.service_area
    if (type === 'confidential') {
      j.check('says the location is withheld', text.includes('Location withheld'), {
        expected: 'Location withheld',
        actual: text.slice(0, 200),
        url: page.url(),
      })
      // Nothing about where it is may reach the browser: not the page text, not its data payload, not structured data.
      const leaks: string[] = []
      if (rec!.latitude != null)
        for (const n of [rec!.latitude, rec!.longitude])
          if (html.includes(String(n))) leaks.push(`stored coordinate ${n}`)
      if (/"?latitude"?\s*:\s*-?\d/.test(html.replace(/\\"/g, '"')))
        leaks.push('a latitude value in the page data')
      if (/"?longitude"?\s*:\s*-?\d/.test(html.replace(/\\"/g, '"')))
        leaks.push('a longitude value in the page data')
      if (/"geo"\s*:/.test(html)) leaks.push('geo in structured data')
      if (/streetAddress/.test(html)) leaks.push('streetAddress in structured data')
      if (rec!.address && /\d/.test(rec!.address) && html.includes(rec!.address))
        leaks.push('street address')
      j.check(
        'a confidential listing reveals no coordinates or address anywhere in the page (B119)',
        leaks.length === 0,
        { expected: 'none', actual: leaks, url: page.url() }
      )
    } else {
      j.check(
        'says no walk-in address is listed',
        text.includes('No walk-in address listed. Contact them to get started.') ||
          (area?.type || '').toLowerCase() === 'nationwide',
        {
          expected: 'No walk-in address listed. Contact them to get started.',
          actual: text.slice(0, 200),
          url: page.url(),
        }
      )
    }
    if (
      (area?.type || '').toLowerCase() === 'county' &&
      (await loc.locator('img, [data-map-engine]').count()) > 0
    ) {
      j.check('county areas are described as "Shaded area: …"', /Shaded area: /.test(text), {
        expected: 'Shaded area: …',
        actual: text.slice(0, 250),
        url: page.url(),
      })
    }
    if (type === 'hotline') {
      const links = await page
        .locator('aside[aria-label="Contact and location"] a')
        .evaluateAll((a) => a.map((x) => x.getAttribute('href') || ''))
      j.check(
        "the hotline's phone is the main action (first in the contact card)",
        links[0]?.startsWith('tel:'),
        { expected: 'tel: first', actual: links.slice(0, 3), url: page.url() }
      )
    }
    // Opening the free map must show shading, never a pin.
    const explore = loc.getByRole('button', { name: /explore map/i })
    if (await explore.count()) {
      await explore.click()
      await expect(page.locator('[data-map-engine="leaflet"]').first()).toBeVisible({
        timeout: 15_000,
      })
      await page.waitForTimeout(1500)
      await j.shot(page, `${type}-map`)
      j.check(
        'the interactive map has no pin',
        (await page.locator('[data-map-engine="leaflet"] .leaflet-marker-icon').count()) === 0,
        {
          expected: 0,
          actual: await page.locator('[data-map-engine="leaflet"] .leaflet-marker-icon').count(),
          url: page.url(),
        }
      )
    }
    await j.pageChecks(page, type)
  })
}

import type { Page } from '@playwright/test'
import { test, expect, type Journey } from './lib/fixtures'
import { checkCards, readCards } from './lib/contracts'
import {
  captionNumbers,
  mapButtonNames,
  mapState,
  markerTitles,
  pressMap,
  waitForMap,
} from './lib/maps'
import { resourcesByNames } from './lib/db'
import { resultsCount } from './lib/places'
import { benicia } from './lib/urls'

/**
 * J3. Use the map (P1, P2, P3). Runs on /resources, /search and a city page: B117 says every
 * one of them must map every match, not only the current page of 20.
 */
const pages = [
  { kind: '/resources', url: benicia() },
  { kind: '/search', url: benicia().replace('/resources?', '/search?') },
  { kind: 'city page', url: '/ca/oakland' },
]

for (const pg of pages) {
  test.describe(`J3 map on ${pg.kind}`, () => {
    test(`J3 caption and cards on ${pg.kind}`, async ({ page, journey: j }) => {
      await page.goto(pg.url)
      await expect(page.getByTestId('resource-card').first()).toBeVisible({ timeout: 20_000 })
      if (j.isPhone) await page.getByRole('button', { name: 'Map', exact: true }).click()
      await waitForMap(page)
      await j.shot(page, 'map')
      const n = await resultsCount(page)
      const cap = await captionNumbers(page)
      j.check('caption "Map shows X of N" matches the result count', cap?.total === n, {
        expected: `N = ${n}`,
        actual: cap,
        url: page.url(),
      })
      j.check(
        'the map shows every match, not one page (B117)',
        cap !== null && cap.shown === cap.total,
        { expected: `Map shows ${cap?.total} of ${cap?.total}`, actual: cap, url: page.url() }
      )
      if (j.isPhone) await page.getByRole('button', { name: 'List', exact: true }).click()
      const cards = await readCards(page)
      checkCards(j, cards, {
        url: page.url(),
        label: `${pg.kind} cards (Map button only when on the map)`,
      })
    })

    test(`J3 Map button, popup and repeat press on ${pg.kind}`, async ({ page, journey: j }) => {
      await page.goto(pg.url)
      await expect(page.getByTestId('resource-card').first()).toBeVisible({ timeout: 20_000 })
      const names = await mapButtonNames(page)
      test.skip(names.length === 0, 'no mappable cards on this page')
      if (j.isPhone) await phoneMapPress(j, page, names)
      else await desktopMapPress(j, page, names)
    })

    test(`J3 pin click and "Search this map area" on ${pg.kind}`, async ({ page, journey: j }) => {
      await page.goto(pg.url)
      await expect(page.getByTestId('resource-card').first()).toBeVisible({ timeout: 20_000 })
      if (j.isPhone) await page.getByRole('button', { name: 'Map', exact: true }).click()
      await waitForMap(page)
      await pinClick(j, page)
      await searchThisArea(j, page)
    })
  })
}

test('J3 a clustered pin opens at zoom 15 (city page)', async ({ page, journey: j }) => {
  await page.goto('/ca/oakland')
  await expect(page.getByTestId('resource-card').first()).toBeVisible({ timeout: 20_000 })
  const names = await mapButtonNames(page)
  if (j.isPhone) await page.getByRole('button', { name: 'Map', exact: true }).click()
  await waitForMap(page)
  // The city page fits every pin, so a pin that is not on screen now is folded into a cluster.
  const present = new Set(await markerTitles(page))
  const physical = new Set(
    resourcesByNames(names)
      .filter((r) => (r.address_type || 'physical') === 'physical')
      .map((r) => r.name)
  )
  const clustered = names.find((n) => physical.has(n) && !present.has(n))
  test.skip(!clustered, 'no clustered pin on this page')
  const before = await mapState(page)
  if (j.isPhone) await page.getByRole('button', { name: 'List', exact: true }).click()
  await pressMap(page, clustered!)
  const after = await mapState(page, clustered)
  await j.shot(page, 'clustered-pin')
  j.check('a clustered pin opens at zoom 15 or closer', (after.zoom ?? 0) >= 15, {
    expected: '>= 15',
    actual: { before: before.zoom, after: after.zoom, name: clustered },
    url: page.url(),
  })
  j.check('its popup shows the listing', after.popupText.includes(clustered!.slice(0, 20)), {
    expected: clustered,
    actual: after.popupText,
    url: page.url(),
  })
})

async function desktopMapPress(j: Journey, page: Page, names: string[]) {
  await waitForMap(page)
  for (let i = 0; i < 3; i++) {
    await page.click('.leaflet-control-zoom-in')
    await page.waitForTimeout(500)
  }
  // Targets whose pin is off screen after zooming in: the reported failure case (B113).
  const targets: string[] = []
  for (const name of names) {
    if (!(await mapState(page, name)).markerInside) targets.push(name)
    if (targets.length === 2) break
  }
  j.check('found cards whose pin is off screen', targets.length > 0, {
    expected: '>= 1',
    actual: targets.length,
    url: page.url(),
  })
  for (const [i, name] of targets.entries()) {
    await pressMap(page, name)
    const s = await mapState(page, name)
    if (i === 0) await j.shot(page, 'after-map-press')
    j.check(`Map pans to "${name}" with its popup open`, s.popupText.includes(name.slice(0, 20)), {
      expected: name,
      actual: s.popupText,
      url: page.url(),
    })
    j.check(
      `popup is on screen: inside the map and the window (${name})`,
      s.popupInMap === true && s.popupInViewport === true,
      {
        expected: 'inside map and viewport',
        actual: { inMap: s.popupInMap, inViewport: s.popupInViewport },
        url: page.url(),
      }
    )
    j.check(`popup is clear of the zoom buttons (${name})`, s.popupClearOfZoom === true, {
      expected: true,
      actual: s.popupClearOfZoom,
      url: page.url(),
    })
  }
  if (!targets.length) return
  // Repeat: close the popup, drag the map away, press the same card again.
  const name = targets[0]
  await page.keyboard.press('Escape')
  const box = (await page.locator('[data-map-engine="leaflet"]').boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 300, box.y + box.height / 2 + 200, { steps: 10 })
  await page.mouse.up()
  await page.waitForTimeout(800)
  await pressMap(page, name)
  const again = await mapState(page, name)
  await j.shot(page, 'repeat-press')
  j.check(
    'pressing the same card again shows it again',
    again.popupText.includes(name.slice(0, 20)) && again.popupInViewport === true,
    { expected: name, actual: again, url: page.url() }
  )
}

async function phoneMapPress(j: Journey, page: Page, names: string[]) {
  const name = names[Math.min(3, names.length - 1)]
  await pressMap(page, name)
  await page.waitForTimeout(1200)
  const s = await mapState(page, name)
  await j.shot(page, 'after-map-press')
  const mapVisible = s.map && s.mapTop >= s.headerBottom - 2 && s.mapTop < s.innerHeight
  j.check('on a phone the map scrolls into view below the header', mapVisible, {
    expected: `map top between header bottom (${Math.round(s.headerBottom)}) and window height`,
    actual: { top: Math.round(s.mapTop), header: Math.round(s.headerBottom) },
    url: page.url(),
  })
  j.check(
    'popup shows the listing and is on screen',
    s.popupText.includes(name.slice(0, 20)) && s.popupInViewport === true,
    {
      expected: name,
      actual: { text: s.popupText, inViewport: s.popupInViewport },
      url: page.url(),
    }
  )
  j.check('popup is clear of the zoom buttons', s.popupClearOfZoom === true, {
    expected: true,
    actual: s.popupClearOfZoom,
    url: page.url(),
  })
  // Back to the list and press the same card again.
  await page.getByRole('button', { name: 'List', exact: true }).click()
  await pressMap(page, name)
  await page.waitForTimeout(1000)
  const again = await mapState(page, name)
  j.check(
    'pressing the same card again shows it again',
    again.popupText.includes(name.slice(0, 20)) && again.popupInViewport === true,
    { expected: name, actual: again, url: page.url() }
  )
}

async function pinClick(j: Journey, page: Page) {
  // Open up any cluster until a single pin is on screen.
  for (let i = 0; i < 8 && (await markerTitles(page)).length === 0; i++) {
    await page.locator('[data-map-engine="leaflet"] .marker-cluster').first().click()
    await page.waitForTimeout(900)
  }
  const titles = await markerTitles(page)
  if (!titles.length) {
    j.skip('pin click', 'no single pin could be reached')
    return
  }
  const title = titles[0]
  await page
    .locator(
      `[data-map-engine="leaflet"] .leaflet-marker-icon[title="${title.replace(/"/g, '\\"')}"]`
    )
    .first()
    .click({ force: true })
  await page.waitForTimeout(1500)
  await j.shot(page, 'pin-click')
  const card = page
    .getByTestId('resource-card')
    .filter({ has: page.getByRole('heading', { level: 2, name: title, exact: true }) })
    .first()
  const onPage = (await card.count()) > 0
  if (onPage) {
    const inView = await card.evaluate((el) => {
      const b = el.getBoundingClientRect()
      return b.top < window.innerHeight && b.bottom > 0
    })
    j.check('clicking a pin scrolls the list to its card', inView, {
      expected: 'card in the window',
      actual: 'card off screen',
      url: page.url(),
    })
  } else {
    const alert = page.locator('#selected-map-result')
    j.check(
      'a pin whose card is on another page shows "Selected on map: …"',
      (await alert.count()) === 1 &&
        (await alert.innerText()).includes(`Selected on map: ${title}`),
      {
        expected: `Selected on map: ${title}`,
        actual: await alert.allInnerTexts(),
        url: page.url(),
      }
    )
  }
}

async function searchThisArea(j: Journey, page: Page) {
  if (j.isPhone && (await page.locator('[data-map-engine="leaflet"]').count()) === 0)
    await page.getByRole('button', { name: 'Map', exact: true }).click()
  const before = page.url()
  await page.click('.leaflet-control-zoom-in')
  await page.waitForTimeout(800) // a visitor needs longer than the zoom animation to reach the button
  const button = page.getByRole('button', { name: 'Search this map area' })
  await expect(button).toBeVisible({ timeout: 8_000 })
  await j.shot(page, 'search-this-area-offered')
  await button.click()
  await page.waitForURL((u) => u.toString() !== before && /north=/.test(u.search), {
    timeout: 15_000,
  })
  await expect(
    page
      .locator('h2')
      .filter({ hasText: /^[\d,]+ resources?$/ })
      .first()
  ).toBeVisible({ timeout: 20_000 })
  await j.shot(page, 'search-this-area-results')
  const q = new URL(page.url()).searchParams
  j.check(
    '"Search this map area" reloads the results for the map bounds',
    ['north', 'south', 'east', 'west'].every((k) => q.has(k)),
    { expected: 'north/south/east/west in the URL', actual: page.url(), url: page.url() }
  )
  const n = await resultsCount(page).catch(() => 0)
  if (j.isPhone && (await page.locator('[data-map-engine="leaflet"]').count()) === 0)
    await page.getByRole('button', { name: 'Map', exact: true }).click()
  const cap = await captionNumbers(page)
  j.check('caption matches the new result count', cap?.total === n, {
    expected: `N = ${n}`,
    actual: cap,
    url: page.url(),
  })
}

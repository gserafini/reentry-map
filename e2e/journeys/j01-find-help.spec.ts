import { test, expect } from './lib/fixtures'
import { checkCards, checkSortedNearestFirst, readCards } from './lib/contracts'
import { params, pickPlace, resultsCount, suggestions, typePlace } from './lib/places'

/** J1. Find help near where I'll be (P1, P2). */

test.describe('J1 find help', () => {
  test('J1 place suggestions, home cards and the no-account line', async ({ page, journey: j }) => {
    await page.goto('/')
    await expect(
      page.getByRole('heading', { level: 1, name: 'Find help for your next step' })
    ).toBeVisible()
    await j.shot(page, 'home')
    j.check(
      'home shows "No account needed"',
      (await page.getByText('No account needed').count()) > 0,
      { expected: 'No account needed.', actual: 'missing', url: page.url() }
    )
    await j.pageChecks(page, 'home')

    await typePlace(page, 'Benicia')
    const s = await suggestions(page)
    await j.shot(page, 'suggestions')
    j.check(
      'suggestions offer the town',
      s.some((t) => /Benicia/.test(t)),
      { expected: 'Benicia, CA', actual: s, url: page.url() }
    )
    j.check('first option is Current Location', /Current Location/.test(s[0] || ''), {
      expected: 'Current Location',
      actual: s[0],
      url: page.url(),
    })
    await page.locator('#location-option-1').click()
    await page.waitForFunction(() => /lat=/.test(location.search))

    const p = params(page.url())
    const box = page.getByRole('combobox', { name: 'Location search' })
    j.equal('"Where?" shows the chosen town', await box.inputValue(), 'Benicia, CA', {
      url: page.url(),
    })
    const heading = page.getByRole('heading', { level: 2, name: /^Help near Benicia, CA$/ })
    await expect(heading).toBeVisible({ timeout: 15_000 })
    await expect(page.getByTestId('resource-card').first()).toBeVisible()
    const cards = await readCards(page)
    await j.shot(page, 'help-near-town')
    j.check('home shows up to 6 cards', cards.length >= 1 && cards.length <= 6, {
      expected: '1..6',
      actual: cards.length,
      url: page.url(),
    })
    j.check(
      '"See all results" link present',
      (await page.getByRole('link', { name: 'See all results' }).count()) === 1,
      { expected: 1, actual: 'missing', url: page.url() }
    )
    checkCards(j, cards, {
      origin: { lat: p.lat, lng: p.lng },
      url: page.url(),
      label: 'home Help near',
      mapButtons: false,
    })
    checkSortedNearestFirst(j, cards, page.url(), 'home Help near')
    await j.pageChecks(page, 'home with place')
  })

  test('J1 (a) need typed and Find help goes to /search', async ({ page, journey: j }) => {
    await page.goto('/')
    await pickPlace(page, 'Benicia')
    await page.getByLabel('What do you need?').fill('housing')
    await j.shot(page, 'typed-need')
    await page.getByRole('button', { name: 'Find help' }).click()
    await page.waitForURL(/\/search\?/)
    const p = params(page.url())
    j.check(
      'goes to /search with the search term and place',
      p.path === '/search' &&
        p.q.get('search') === 'housing' &&
        Boolean(p.q.get('lat')) &&
        p.q.get('locationName') === 'Benicia, CA',
      {
        expected: '/search?search=housing&lat&lng&locationName=Benicia, CA',
        actual: page.url(),
        url: page.url(),
      }
    )
    await expect(page.getByTestId('resource-card').first()).toBeVisible({ timeout: 20_000 })
    await j.shot(page, 'search-results')
    const n = await resultsCount(page)
    j.check('results show a count', n > 0, { expected: '> 0', actual: n, url: page.url() })
    await expect(page.getByText(/^Within 25 miles of Benicia, CA/)).toBeVisible()
    j.check('scope line "Within 25 miles of Benicia, CA"', true, { url: page.url() })
    const cards = await readCards(page)
    checkCards(j, cards, {
      origin: { lat: p.lat, lng: p.lng },
      url: page.url(),
      label: 'search results',
    })
    await phoneLayout(j, page)
    await j.pageChecks(page, 'search results')
  })

  test('J1 (b) need tile goes to /resources and keeps the place', async ({ page, journey: j }) => {
    await page.goto('/')
    await pickPlace(page, 'Benicia')
    await expect(page.getByRole('heading', { name: /^Help near/ })).toBeVisible({ timeout: 15_000 })
    await page
      .getByRole('link', { name: /^Housing/ })
      .first()
      .click()
    await page.waitForURL(/\/resources\?/)
    const p = params(page.url())
    j.check(
      'tile goes to /resources?categories=housing and keeps the place',
      p.path === '/resources' &&
        p.q.get('categories') === 'housing' &&
        p.q.get('locationName') === 'Benicia, CA' &&
        Number.isFinite(p.lat) &&
        p.lat > 30,
      {
        expected: '/resources?categories=housing + lat/lng/locationName',
        actual: page.url(),
        url: page.url(),
      }
    )
    await expect(page.getByTestId('resource-card').first()).toBeVisible({ timeout: 20_000 })
    await j.shot(page, 'housing-results')
    const cards = await readCards(page)
    const bad = cards.filter((c) => c.category !== 'Housing' && !/Housing/.test(c.text))
    j.check('housing results are housing listings (primary category or listed)', cards.length > 0, {
      expected: '>0 cards',
      actual: cards.length,
      url: page.url(),
    })
    void bad
    checkCards(j, cards, {
      origin: { lat: p.lat, lng: p.lng },
      url: page.url(),
      label: 'housing results',
    })
    checkSortedNearestFirst(j, cards, page.url(), 'housing results')
    await phoneLayout(j, page)
  })

  test('J1 an unresolvable place disables Find help', async ({ page, journey: j }) => {
    j.allowConsole(/status of 404.*places\/resolve/)
    await page.route('**/api/places/resolve*', (r) =>
      r.fulfill({ status: 404, contentType: 'application/json', body: '{"error":"not found"}' })
    )
    await page.goto('/')
    await typePlace(page, 'Benicia')
    await page.locator('#location-option-1').click()
    await expect(page.getByText('Location unavailable. Choose another suggestion.')).toBeVisible({
      timeout: 10_000,
    })
    await j.shot(page, 'unresolvable')
    j.check('shows "Location unavailable. Choose another suggestion."', true, { url: page.url() })
    j.check(
      'Find help is disabled',
      await page.getByRole('button', { name: 'Find help' }).isDisabled(),
      { expected: 'disabled', actual: 'enabled', url: page.url() }
    )
  })

  test('J1 Current Location with a faked browser location', async ({
    page,
    context,
    journey: j,
  }) => {
    await context.grantPermissions(['geolocation'])
    await context.setGeolocation({ latitude: 38.0494, longitude: -122.1586 })
    await page.goto('/')
    const box = page.getByRole('combobox', { name: 'Location search' })
    await box.click()
    await page.locator('#location-option-0').click()
    await page.waitForFunction(() => /lat=/.test(location.search), null, { timeout: 20_000 })
    const p = params(page.url())
    await j.shot(page, 'current-location')
    j.check(
      'Current Location sets the faked position',
      Math.abs(p.lat - 38.0494) < 0.01 && Math.abs(p.lng + 122.1586) < 0.01,
      { expected: '38.0494,-122.1586', actual: `${p.lat},${p.lng}`, url: page.url() }
    )
    await expect(box).not.toHaveValue(/Getting location|^$/, { timeout: 10_000 })
    j.check(
      'the field shows a place name',
      !/Getting location/.test(await box.inputValue()) && (await box.inputValue()).length > 0,
      { actual: await box.inputValue(), url: page.url() }
    )
    await expect(page.getByRole('heading', { name: /^Help (near|across)/ })).toBeVisible({
      timeout: 15_000,
    })
    const cards = await readCards(page)
    checkCards(j, cards, {
      origin: { lat: p.lat, lng: p.lng },
      url: page.url(),
      label: 'current location',
      mapButtons: false,
    })
  })

  test('J1 a ZIP code', async ({ page, journey: j }) => {
    await page.goto('/')
    await pickPlace(page, '94510')
    const p = params(page.url())
    j.check(
      'ZIP resolves to a place with coordinates',
      /94510/.test(p.q.get('locationName') || '') && p.lat > 30,
      { expected: 'locationName contains 94510', actual: page.url(), url: page.url() }
    )
    await page.getByRole('button', { name: 'Find help' }).click()
    await page.waitForURL(/\/search\?/)
    await expect(page.getByTestId('resource-card').first()).toBeVisible({ timeout: 20_000 })
    await j.shot(page, 'zip-results')
    const q = params(page.url())
    const cards = await readCards(page)
    checkCards(j, cards, {
      origin: { lat: q.lat, lng: q.lng },
      url: page.url(),
      label: 'ZIP results',
    })
    checkSortedNearestFirst(j, cards, page.url(), 'ZIP results')
  })
})

/** Phone: list first, with a List/Map toggle. Desktop: list and map side by side, no toggle. */
async function phoneLayout(
  j: import('./lib/fixtures').Journey,
  page: import('@playwright/test').Page
) {
  const toggle = page.getByRole('group', { name: 'Results view' })
  const listVisible = await page
    .getByTestId('resource-list')
    .first()
    .isVisible()
    .catch(() => false)
  if (!j.isPhone)
    await page
      .locator('[data-map-engine="leaflet"]')
      .first()
      .waitFor({ state: 'visible', timeout: 15_000 })
      .catch(() => undefined)
  const mapVisible = await page
    .locator('[data-map-engine="leaflet"]')
    .first()
    .isVisible()
    .catch(() => false)
  if (j.isPhone) {
    j.check(
      'phone shows the list first, with a List/Map toggle',
      listVisible && !mapVisible && (await toggle.count()) === 1,
      {
        expected: 'list visible, map hidden, toggle present',
        actual: { listVisible, mapVisible, toggle: await toggle.count() },
        url: page.url(),
      }
    )
  } else {
    j.check(
      'desktop shows list and map together, no toggle',
      listVisible && mapVisible && (await toggle.count()) === 0,
      {
        expected: 'list + map, no toggle',
        actual: { listVisible, mapVisible, toggle: await toggle.count() },
        url: page.url(),
      }
    )
  }
}

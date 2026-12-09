import { test, expect } from './lib/fixtures'
import { checkCards, readCards } from './lib/contracts'
import { query } from './lib/db'
import { resultsCount } from './lib/places'
import { resourcesByNames } from './lib/db'
import { BENICIA, benicia } from './lib/urls'

/** J5. Browse a place (P2, P3): state, city, city and category, tag; 404s; the empty search. */

const titles = new Map<string, string>()
const canonicalPath = (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    const c = document.querySelector('link[rel=canonical]')?.getAttribute('href')
    return c ? new URL(c).pathname + new URL(c).search : null
  })

const pages = [
  { name: 'state page', path: '/ca', h1: 'Find help in California' },
  { name: 'city page', path: '/ca/oakland', h1: 'Resources in Oakland, CA' },
  { name: 'city and category page', path: '/ca/oakland/category/food', h1: 'Food in Oakland, CA' },
]

for (const p of pages) {
  test(`J5 ${p.name}: title, H1, canonical`, async ({ page, journey: j }) => {
    const res = await page.goto(p.path)
    j.check('HTTP 200', res?.status() === 200, {
      expected: 200,
      actual: res?.status(),
      url: page.url(),
    })
    await j.shot(page, p.name)
    const h1 = await page.getByRole('heading', { level: 1 }).allInnerTexts()
    j.equal('H1', h1, [p.h1], { url: page.url() })
    const title = await page.title()
    j.check('has its own title', title.length > 10 && !titles.has(`${title}`), {
      expected: 'a title no other page here has',
      actual: title,
      url: page.url(),
    })
    titles.set(title, p.path)
    j.equal('canonical link is self-referencing', await canonicalPath(page), p.path, {
      url: page.url(),
    })
    j.check(
      'has a meta description',
      Boolean(await page.locator('meta[name=description]').getAttribute('content')),
      { expected: 'present', actual: 'missing', url: page.url() }
    )
    await j.pageChecks(page, p.name)
  })
}

test('J5 city page groups listings under the three section headings', async ({
  page,
  journey: j,
}) => {
  await page.goto('/ca/oakland')
  await expect(page.getByTestId('resource-card').first()).toBeVisible()
  await j.shot(page, 'city-groups')
  const groups = await page.evaluate(() =>
    [...document.querySelectorAll('section[aria-label]')]
      .filter((s) =>
        ['Places to visit', 'Services covering this area', 'Service area to confirm'].includes(
          s.getAttribute('aria-label') || ''
        )
      )
      .map((s) => ({
        label: s.getAttribute('aria-label'),
        names: [...s.querySelectorAll('[data-testid="resource-card"] h2')].map(
          (h) => h.textContent || ''
        ),
      }))
  )
  j.check('listings are grouped under the known section headings', groups.length >= 1, {
    expected: '>= 1 section',
    actual: groups.map((g) => `${g.label} (${g.names.length})`),
    url: page.url(),
  })
  const all = groups.flatMap((g) => g.names)
  const recs = resourcesByNames(all)
  const wrong: string[] = []
  for (const g of groups) {
    for (const n of g.names) {
      const r = recs.find((x) => x.name === n)
      if (!r) continue
      const physical = (r.address_type || 'physical') === 'physical'
      const hasArea = Boolean(r.service_area?.values?.length || r.service_area?.name)
      const want = physical
        ? 'Places to visit'
        : hasArea
          ? 'Services covering this area'
          : 'Service area to confirm'
      if (want !== g.label) wrong.push(`${n}: in "${g.label}", record says "${want}"`)
    }
  }
  j.check('each listing is under the section its record says', wrong.length === 0, {
    expected:
      'physical -> Places to visit; area -> Services covering; neither -> Service area to confirm',
    actual: wrong.slice(0, 5),
    url: page.url(),
  })
  checkCards(j, await readCards(page), { url: page.url(), label: 'city page' })
})

test('J5 a tag page redirects to /resources?tags=', async ({ page, journey: j }) => {
  const tag =
    query<{ t: string }>(
      `select t from (select unnest(tags) t, count(*) over (partition by 1) from resources where status = 'active') x group by t order by count(*) desc limit 1`
    )[0]?.t || 'free'
  const res = await page.goto(`/tag/${tag}`)
  await expect(page.getByRole('heading', { level: 2 }).first()).toBeVisible()
  const u = new URL(page.url())
  j.check(
    'redirects to /resources?tags=…',
    u.pathname === '/resources' && u.searchParams.get('tags') === tag,
    { expected: `/resources?tags=${tag}`, actual: page.url(), url: page.url() }
  )
  j.check('final page is HTTP 200', res?.status() === 200, {
    expected: 200,
    actual: res?.status(),
    url: page.url(),
  })
  const n = await resultsCount(page)
  j.check('a real tag finds listings', n > 0, { expected: '> 0', actual: n, url: page.url() })
  await expect(page.getByText(`Tag: ${tag}`)).toBeVisible()
  await j.shot(page, 'tag-results')
  checkCards(j, await readCards(page), { url: page.url(), label: 'tag results' })
})

test('J5 unknown states, cities and categories return 404', async ({ request, journey: j }) => {
  for (const path of [
    '/zz',
    '/ca/no-such-city-zzz',
    '/ca/oakland/category/not-a-category',
    '/ca/oakland/no-such-listing-zzz',
    '/category/not-a-category',
  ]) {
    const res = await request.get(path, { maxRedirects: 0 })
    j.check(`${path} returns 404`, res.status() === 404, {
      expected: 404,
      actual: res.status(),
      url: path,
    })
  }
})

test('J5 an empty search shows the empty state with the way out', async ({ page, journey: j }) => {
  await page.goto(`${benicia()}&search=zzqxjv`)
  await expect(page.getByRole('main').getByText('No matching resources in this area')).toBeVisible({
    timeout: 20_000,
  })
  await j.shot(page, 'empty-search')
  const try50 = page.getByRole('link', { name: 'Try 50 miles' })
  const browse = page.getByRole('link', { name: 'Browse all help in this area' })
  j.check('"Try 50 miles" offered', (await try50.count()) === 1, {
    expected: 1,
    actual: await try50.count(),
    url: page.url(),
  })
  j.check('"Browse all help in this area" offered', (await browse.count()) === 1, {
    expected: 1,
    actual: await browse.count(),
    url: page.url(),
  })
  await browse.click()
  await expect(page.getByTestId('resource-card').first()).toBeVisible({ timeout: 20_000 })
  const q = new URL(page.url()).searchParams
  j.check(
    '"Browse all help" drops the search term and keeps the place',
    !q.has('search') && q.get('locationName') === BENICIA.name && (await resultsCount(page)) > 0,
    { expected: 'results for Benicia without search', actual: page.url(), url: page.url() }
  )
})

test('J5 a town with no results shows the empty state', async ({ page, journey: j }) => {
  // A point in the Black Rock Desert, Nevada: no listing within 25 miles at the time of writing.
  const url = '/resources?lat=40.65&lng=-119.35&distance=25&locationName=Gerlach%2C+NV'
  await page.goto(url)
  await expect(page.getByRole('heading', { level: 2 }).first()).toBeVisible({ timeout: 20_000 })
  const n = await resultsCount(page)
  if (n > 0) {
    j.skip(
      'empty state for a town with no results',
      `${n} results now cover the test point; pick another point`,
      page.url()
    )
    return
  }
  await j.shot(page, 'no-results-town')
  j.check(
    'shows "No matching resources in this area"',
    await page.getByRole('main').getByText('No matching resources in this area').isVisible(),
    { expected: 'visible', actual: 'missing', url: page.url() }
  )
  j.check(
    'offers "Try 50 miles"',
    (await page.getByRole('link', { name: 'Try 50 miles' }).count()) === 1,
    { expected: 1, actual: 'missing', url: page.url() }
  )
  await page.getByRole('link', { name: 'Try 50 miles' }).click()
  await page.waitForURL(/distance=50/)
  j.check('"Try 50 miles" sets distance=50', true, { url: page.url() })
})

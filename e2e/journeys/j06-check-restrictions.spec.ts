import { test, expect } from './lib/fixtures'
import { checkCards, checkListingPage, readCards } from './lib/contracts'
import { query, resourcesByNames, type DbResource, RESOURCE_COLUMNS } from './lib/db'
import { golden, restrictedHousingCity } from './lib/golden'
import { listingPath } from './lib/urls'

/** J6. Check restrictions before travelling (P4): registry housing and MAT treatment. */

async function listingChecks(
  page: import('@playwright/test').Page,
  j: import('./lib/fixtures').Journey,
  rec: DbResource,
  label: string
) {
  const res = await page.goto(listingPath(rec))
  j.check(`HTTP 200 (${label})`, res?.status() === 200, {
    expected: 200,
    actual: res?.status(),
    url: page.url(),
  })
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await j.shot(page, label)
  const text = (await page.locator('article').first().innerText()).replace(/\s+/g, ' ')
  const restricted = Boolean(rec.record_restrictions?.trim())
  j.check(
    `restriction text appears exactly as recorded, only when present (${label})`,
    restricted
      ? text.includes(rec.record_restrictions!.trim().replace(/\s+/g, ' ')) &&
          text.includes('Record-related restrictions')
      : !text.includes('Record-related restrictions'),
    {
      expected: restricted ? rec.record_restrictions : 'no restrictions section',
      actual: restricted ? 'text missing' : 'section present',
      url: page.url(),
    }
  )
  j.check(
    `"Built for people with records" only on reentry-focused listings (${label})`,
    text.includes('Built for people with records') === (rec.reentry_focused === true),
    {
      expected: rec.reentry_focused,
      actual: text.includes('Built for people with records'),
      url: page.url(),
    }
  )
  j.check(
    `retired "Accepts individuals with criminal records" badge never appears (${label})`,
    !(await page.content()).includes('Accepts individuals with criminal records'),
    { expected: 'absent', actual: 'present', url: page.url() }
  )
  await checkListingPage(j, page, rec, label)
}

test('J6 record-restricted housing in a city, with and without restrictions', async ({
  page,
  journey: j,
}) => {
  const place = restrictedHousingCity()
  test.skip(!place, 'no record-restricted housing in the directory')
  const path = `/${place!.state.toLowerCase()}/${place!.city.toLowerCase().replace(/\s+/g, '-')}/category/housing`
  await page.goto(path)
  await expect(page.getByTestId('resource-card').first()).toBeVisible({ timeout: 20_000 })
  await j.shot(page, 'housing-in-city')
  const cards = await readCards(page)
  checkCards(j, cards, { url: page.url(), label: `housing in ${place!.city}` })
  const recs = resourcesByNames(cards.map((c) => c.name))
  const restricted = recs.filter((r) => r.record_restrictions?.trim()).slice(0, 2)
  const free = recs.filter((r) => !r.record_restrictions?.trim() && !r.reentry_focused).slice(0, 1)
  j.check('the city has a record-restricted housing listing on the page', restricted.length > 0, {
    expected: '>= 1',
    actual: restricted.length,
    url: page.url(),
  })
  for (const r of [
    ...restricted,
    ...free,
    ...[golden().reentry].filter((x): x is DbResource => Boolean(x)),
  ])
    await listingChecks(
      page,
      j,
      r,
      r.record_restrictions
        ? 'restricted'
        : r.reentry_focused
          ? 'reentry-focused'
          : 'no restrictions'
    )
})

test('J6 medication-assisted treatment (MAT) providers', async ({ page, journey: j }) => {
  const mat = query<DbResource>(
    `select ${RESOURCE_COLUMNS} from resources where status = 'active' and address_type = 'physical' and 'substance-abuse' = any(categories)
       and (description ~* 'medication.assisted|\\mMAT\\M|suboxone|buprenorphine|methadone' or array_to_string(services_offered, ' ') ~* 'medication.assisted|\\mMAT\\M|suboxone|buprenorphine|methadone')
       and city is not null and state is not null
       and name in (select name from resources where status = 'active' group by name having count(*) = 1)
     order by md5(id::text) limit 2`
  )
  test.skip(mat.length === 0, 'no MAT providers recorded')
  await page.goto(
    `/resources?search=${encodeURIComponent('medication-assisted')}&categories=substance-abuse`
  )
  await expect(page.getByRole('heading', { level: 2 }).first()).toBeVisible({ timeout: 20_000 })
  await j.shot(page, 'mat-search')
  const cards = await readCards(page)
  j.check('a MAT search finds treatment listings', cards.length > 0, {
    expected: '> 0',
    actual: cards.length,
    url: page.url(),
  })
  checkCards(j, cards, { url: page.url(), label: 'MAT search' })
  for (const r of mat) await listingChecks(page, j, r, `MAT: ${r.name.slice(0, 30)}`)
})

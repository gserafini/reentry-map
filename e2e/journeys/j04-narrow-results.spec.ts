import type { Page } from '@playwright/test'
import { test, expect } from './lib/fixtures'
import { resultsCount } from './lib/places'
import { benicia } from './lib/urls'

/** J4. Narrow the results (P3, P4): filters, distance, sort, search term, paging, clear, Back. */

const sections = (page: Page) =>
  page
    .locator('[data-testid="resource-list"] h2, section h2')
    .filter({ hasText: /^(Places to visit|Services covering this area|Service area to confirm)$/ })
    .allInnerTexts()
/** Filter chips only (the cards' own category badges are chips too). */
const chips = (page: Page) =>
  page
    .locator('main .MuiChip-label')
    .evaluateAll((els) =>
      els.filter((e) => !e.closest('[data-testid="resource-card"]')).map((e) => e.textContent || '')
    )
const state = async (page: Page) => ({
  url: page.url(),
  count: await resultsCount(page),
  q: new URL(page.url()).searchParams,
})

const pager = (page: Page) =>
  page.getByRole('navigation', { name: 'pagination navigation' }).first()

async function openFilters(page: Page) {
  await page.getByRole('button', { name: /^Filters/ }).click()
  const d = page.getByRole('dialog', { name: 'Filter resources' })
  await expect(d).toBeVisible()
  return d
}
async function closeFilters(page: Page) {
  await page.getByRole('button', { name: 'Close filters' }).click()
  await expect(page.getByRole('dialog', { name: 'Filter resources' })).toBeHidden()
}

test('J4 filters, distance, sort, search, paging, clear and Back', async ({ page, journey: j }) => {
  await page.goto(benicia())
  await expect(page.getByTestId('resource-card').first()).toBeVisible({ timeout: 20_000 })
  const full = await state(page)
  await j.shot(page, 'full-results')

  // --- Filters drawer, categories
  const drawer = await openFilters(page)
  await j.shot(page, 'filters-open')
  j.check('Filters opens a drawer labelled "Filter resources"', true, { url: page.url() })
  const housingCount = Number(
    (
      await drawer
        .getByText('Housing', { exact: true })
        .locator('xpath=following::*[1]')
        .first()
        .innerText()
    ).replace(/\D/g, '')
  )
  await drawer.getByRole('checkbox', { name: 'Filter by Housing' }).click()
  await page.waitForURL(/categories=housing/)
  await closeFilters(page)
  await expect(page.getByTestId('resource-card').first()).toBeVisible()
  const housing = await state(page)
  const c1 = await chips(page)
  await j.shot(page, 'housing-only')
  j.check(
    'one category: URL, count and chip change together',
    housing.q.get('categories') === 'housing' &&
      housing.count < full.count &&
      housing.count > 0 &&
      c1.includes('Housing'),
    {
      expected: 'categories=housing, smaller count, Housing chip',
      actual: { url: housing.url, count: housing.count, full: full.count, chips: c1 },
      url: page.url(),
    }
  )
  j.check(
    'the count shown beside Housing in the drawer equals the result count',
    housingCount === housing.count,
    { expected: housingCount, actual: housing.count, url: page.url() }
  )

  await openFilters(page)
  await page.getByRole('checkbox', { name: 'Filter by Food' }).click()
  await page.waitForURL(/categories=(housing%2Cfood|housing,food)/)
  await closeFilters(page)
  const two = await state(page)
  const c2 = await chips(page)
  j.check(
    'two categories: URL, count and chips change together',
    ['housing', 'food'].every((c) => (two.q.get('categories') || '').includes(c)) &&
      two.count >= housing.count &&
      c2.includes('Housing') &&
      c2.includes('Food'),
    {
      expected: 'both categories, count >= housing only, both chips',
      actual: { url: two.url, count: two.count, chips: c2 },
      url: page.url(),
    }
  )

  // --- Distance
  await openFilters(page)
  const slider = page.getByRole('slider', { name: 'Distance filter' })
  await slider.focus()
  await slider.press('End')
  await page.waitForURL(/distance=100/, { timeout: 10_000 })
  await closeFilters(page)
  const wide = await state(page)
  await j.shot(page, 'distance-100')
  j.check(
    'wider distance: URL and count change together',
    wide.q.get('distance') === '100' && wide.count >= two.count,
    {
      expected: 'distance=100, count >= before',
      actual: { distance: wide.q.get('distance'), count: wide.count, before: two.count },
      url: page.url(),
    }
  )
  j.check(
    'the scope line follows the distance',
    await page
      .getByText(/Within 100 miles of Benicia, CA/)
      .first()
      .isVisible(),
    { expected: 'Within 100 miles of Benicia, CA', actual: 'missing', url: page.url() }
  )

  // --- Sort
  await page.getByRole('combobox', { name: 'Sort results' }).click()
  const options = await page.getByRole('option').allInnerTexts()
  await j.shot(page, 'sort-options')
  const nameOpt = page
    .getByRole('option')
    .filter({ hasText: /name.*(a.?z|a to z)|a.?z/i })
    .first()
  j.check('sort offers a name option', (await nameOpt.count()) > 0, {
    expected: 'a name sort option',
    actual: options,
    url: page.url(),
  })
  if (await nameOpt.count()) {
    await nameOpt.click()
    await page.waitForURL(/sort=/)
    await expect(page.getByTestId('resource-card').first()).toBeVisible()
    const sorted = await state(page)
    j.check(
      'sort: URL and count are kept when sorting',
      sorted.count === wide.count &&
        sorted.q.get('sort') !== null &&
        sorted.q.get('categories') === wide.q.get('categories'),
      {
        expected: { count: wide.count, categories: wide.q.get('categories') },
        actual: { count: sorted.count, url: sorted.url },
        url: page.url(),
      }
    )
    const groups = await page
      .getByTestId('resource-list')
      .getByRole('region')
      .evaluateAll((regions) =>
        regions.map((region) => ({
          label: region.getAttribute('aria-label'),
          names: Array.from(region.querySelectorAll('[data-testid="resource-card"] h2'), (h) =>
            (h.textContent || '').trim()
          ),
        }))
      )
    const collator = new Intl.Collator('en-US', { sensitivity: 'base' })
    const outOfOrder = groups.flatMap(({ label, names }) =>
      names.flatMap((name, index) =>
        index > 0 && collator.compare(names[index - 1], name) > 0
          ? [{ section: label, before: names[index - 1], after: name }]
          : []
      )
    )
    j.check(
      'cards are in name order within their section',
      groups.length > 0 && !outOfOrder.length,
      {
        expected: 'A to Z in every section',
        actual: groups.length ? outOfOrder : 'No result sections',
        url: page.url(),
      }
    )
  }
  const secs = await sections(page)
  const note = await page.getByText('Sorted within each section').count()
  j.check(
    '"Sorted within each section" appears exactly when there are two or more sections',
    secs.length > 1 === note > 0,
    {
      expected: `${secs.length} sections -> note ${secs.length > 1}`,
      actual: { sections: secs, note },
      url: page.url(),
    }
  )

  // --- Paging keeps the filters
  const before = await state(page)
  if (before.count > 20) {
    await pager(page)
      .getByRole('link', { name: /^(Go to page 2|2)$/ })
      .first()
      .click()
    await page.waitForURL(/page=2/)
    await expect(page.getByTestId('resource-card').first()).toBeVisible()
    const p2 = await state(page)
    j.check(
      'page 2 keeps the filters, sort and place',
      ['categories', 'distance', 'sort', 'lat', 'lng'].every(
        (k) => p2.q.get(k) === before.q.get(k)
      ) && p2.count === before.count,
      { expected: before.url, actual: p2.url, url: page.url() }
    )
    await j.shot(page, 'page-2')
    await pager(page)
      .getByRole('link', { name: /last page/i })
      .first()
      .click()
    await page.waitForURL((u) => Number(u.searchParams.get('page')) > 2)
    const last = await state(page)
    j.check(
      'the last page keeps the filters',
      ['categories', 'distance', 'sort'].every((k) => last.q.get(k) === before.q.get(k)) &&
        last.count === before.count,
      { expected: before.url, actual: last.url, url: page.url() }
    )
    const lastPage = Number(last.q.get('page'))
    j.check('last page number matches the count', lastPage === Math.ceil(before.count / 20), {
      expected: Math.ceil(before.count / 20),
      actual: lastPage,
      url: page.url(),
    })
    await page.goBack()
    await page.goBack()
    await expect.poll(() => page.url()).toBe(before.url)
    j.check(
      'Back restores the previous state (page 1)',
      (await resultsCount(page)) === before.count,
      { expected: before.url, actual: page.url(), url: page.url() }
    )
  } else {
    j.skip('paging', `only ${before.count} results`)
  }

  // --- Back through the filter changes
  await page.goBack()
  await expect.poll(() => new URL(page.url()).searchParams.get('sort')).toBe(null)
  await expect.poll(() => resultsCount(page), { timeout: 15_000 }).toBe(wide.count)
  const backWide = await state(page)
  j.check(
    'Back undoes the sort',
    backWide.q.get('sort') === null && backWide.count === wide.count,
    { expected: wide.url, actual: backWide.url, url: page.url() }
  )
  await page.goBack()
  await expect.poll(() => new URL(page.url()).searchParams.get('distance')).toBe('25')
  await expect.poll(() => resultsCount(page), { timeout: 15_000 }).toBe(two.count)
  const backTwo = await state(page)
  j.check('Back undoes the distance change', backTwo.count === two.count, {
    expected: two.count,
    actual: backTwo.count,
    url: page.url(),
  })

  // --- Clear: uncheck both categories, or "Clear All"
  await openFilters(page)
  await page.getByRole('button', { name: 'Clear All' }).click()
  await page.waitForFunction(() => !/categories=/.test(location.search))
  await closeFilters(page)
  await expect(page.getByTestId('resource-card').first()).toBeVisible()
  await expect.poll(() => resultsCount(page), { timeout: 15_000 }).toBe(full.count)
  const cleared = await state(page)
  await j.shot(page, 'cleared')
  j.check(
    'clearing returns the full set',
    cleared.count === full.count &&
      cleared.q.get('categories') === null &&
      (await chips(page)).every((c) => c !== 'Housing' && c !== 'Food'),
    { expected: full.count, actual: { count: cleared.count, url: cleared.url }, url: page.url() }
  )
  await j.pageChecks(page, 'results after clearing')
})

test('J4 a search term narrows and "Browse all help in this area" clears it', async ({
  page,
  journey: j,
}) => {
  await page.goto(benicia())
  await expect(page.getByTestId('resource-card').first()).toBeVisible({ timeout: 20_000 })
  const full = await resultsCount(page)
  const toggle = page.getByRole('button', { name: /^Search for help/ })
  if (await toggle.isVisible()) await toggle.click()
  await page.getByLabel('What do you need?').fill('legal')
  await page.getByRole('button', { name: 'Find help' }).click()
  await page.waitForURL(/search=legal/)
  await expect(page.getByTestId('resource-card').first()).toBeVisible({ timeout: 20_000 })
  const s = await state(page)
  await j.shot(page, 'search-term')
  j.check(
    'a search term changes the count and the URL, and keeps the place',
    s.q.get('search') === 'legal' &&
      s.count > 0 &&
      s.count < full &&
      s.q.get('locationName') === 'Benicia, CA',
    {
      expected: 'search=legal, smaller count, same place',
      actual: { url: s.url, count: s.count, full },
      url: page.url(),
    }
  )
  await page.goBack()
  await expect.poll(() => new URL(page.url()).searchParams.get('search')).toBe(null)
  j.check('Back restores the results before the search', (await resultsCount(page)) === full, {
    expected: full,
    actual: await resultsCount(page),
    url: page.url(),
  })
})

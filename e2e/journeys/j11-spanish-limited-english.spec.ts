import { test, expect } from './lib/fixtures'
import { golden } from './lib/golden'
import { fleschKincaid } from './lib/readability'
import { benicia, listingPath } from './lib/urls'
import type { Page } from '@playwright/test'

/**
 * J11. Use it in Spanish or with limited English (P5). The site is English-only today, so this
 * journey mostly records what a Spanish speaker meets. The one required check: a listing's
 * recorded languages appear on it. Reading grades are information only (skip-status checks).
 */
async function grade(j: import('./lib/fixtures').Journey, page: Page, label: string) {
  const text = await page.locator('main').innerText()
  const g = fleschKincaid(text)
  // Information only: a skip-status record that carries the grade as its "actual".
  j.skip(`reading level (Flesch-Kincaid grade) of ${label}`, g, page.url())
  return g
}

test('J11 languages on the Spanish listing, and the English-only page language', async ({
  page,
  journey: j,
}) => {
  const rec = golden().spanish
  test.skip(!rec, 'no listing that offers Spanish')
  await page.goto(listingPath(rec!))
  await expect(page.getByRole('heading', { level: 1, name: rec!.name })).toBeVisible()
  const label = page.getByText('Languages', { exact: true })
  await expect(label).toBeVisible()
  const shown = await label.locator('xpath=following-sibling::*[1]').innerText()
  await j.shot(page, 'spanish-listing')
  j.equal('"Languages" shows the recorded languages', shown, (rec!.languages ?? []).join(', '), {
    url: page.url(),
  })
  j.check('Spanish is among the languages shown', /Spanish/.test(shown), {
    expected: 'Spanish',
    actual: shown,
    url: page.url(),
  })
  const lang = await page.evaluate(() => document.documentElement.lang)
  j.skip(
    'page language for a Spanish speaker (html lang; no translation exists yet)',
    lang,
    page.url()
  )
  const translate = await page
    .getByRole('button', { name: /espa|spanish|translate|language/i })
    .count()
  j.skip('language switch offered on the page', translate > 0 ? 'present' : 'none', page.url())
  await j.pageChecks(page, 'Spanish listing')
})

test('J11 reading level of the home page, a results page and two listings', async ({
  page,
  journey: j,
}) => {
  const grades: Record<string, number> = {}
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  grades.home = (await grade(j, page, 'the home page')).grade
  await j.shot(page, 'home')

  await page.goto(benicia())
  await expect(page.getByTestId('resource-card').first()).toBeVisible({ timeout: 20_000 })
  grades.results = (await grade(j, page, 'a results page (Benicia)')).grade
  await j.shot(page, 'results')

  const g = golden()
  const first = g.physicalHours
  const second = [g.spanish, g.reentry, g.restricted, g.appointment].find(
    (r) => r && r.id !== first?.id
  )
  for (const [key, rec] of [
    ['listing (full hours)', first],
    ['listing (second)', second],
  ] as const) {
    if (!rec) continue
    await page.goto(listingPath(rec))
    await expect(page.getByRole('heading', { level: 1, name: rec.name })).toBeVisible()
    grades[key] = (await grade(j, page, key)).grade
    await j.shot(page, key)
  }
  j.check(
    'every page produced a reading grade',
    Object.values(grades).every((g) => g > 0),
    {
      expected: 'a grade for each page',
      actual: grades,
    }
  )
})

test('J11 a Spanish search finds listings that offer Spanish (information only)', async ({
  page,
  journey: j,
}) => {
  await page.goto(`${benicia()}&search=Spanish`)
  await page.waitForLoadState('domcontentloaded')
  await page.waitForTimeout(2500)
  const h = await page
    .locator('h2')
    .filter({ hasText: /^[\d,]+ resources?$/ })
    .first()
    .innerText()
    .catch(() => 'no result count')
  await j.shot(page, 'spanish-search')
  j.skip('results for the search term "Spanish" near Benicia', h, page.url())
  await j.pageChecks(page, 'Spanish search results', { axe: false })
})

import type { Page } from '@playwright/test'

/** Type a place into "Where?" and pick suggestion N (0 is "Current Location"). */
export async function typePlace(page: Page, text: string) {
  const box = page.getByRole('combobox', { name: 'Location search' })
  await box.click()
  await box.fill(text)
  await page.locator('#location-option-1').waitFor({ state: 'visible', timeout: 15_000 })
  return box
}
export const suggestions = (page: Page) =>
  page.locator('#location-suggestions [role="option"]').allInnerTexts()

export async function pickPlace(page: Page, text: string, optionText?: RegExp) {
  const box = await typePlace(page, text)
  if (optionText)
    await page.locator('[role="option"]').filter({ hasText: optionText }).first().click()
  else await page.locator('#location-option-1').click()
  // The place is committed once the URL carries coordinates.
  await page.waitForFunction(() => /lat=/.test(location.search), null, { timeout: 15_000 })
  return box
}

export function params(url: string) {
  const u = new URL(url)
  return {
    path: u.pathname,
    q: u.searchParams,
    lat: Number(u.searchParams.get('lat')),
    lng: Number(u.searchParams.get('lng')),
  }
}

export async function resultsCount(page: Page): Promise<number> {
  const t = await page
    .locator('h2')
    .filter({ hasText: /^[\d,]+ resources?$/ })
    .first()
    .innerText()
  return Number(t.replace(/\D/g, ''))
}

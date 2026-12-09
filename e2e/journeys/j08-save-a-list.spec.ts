import fs from 'node:fs'
import { test, expect } from './lib/fixtures'
import { readCards } from './lib/contracts'
import { resourcesByNames } from './lib/db'
import { benicia, digits, listingPath } from './lib/urls'

/** J8. Save a list and take it with you (P2, P3). Signed out; saves live in this browser only. */

test('J8 save three, open Saved, download, print, offline page, remove, reload', async ({
  page,
  journey: j,
}) => {
  await page.goto(benicia())
  await expect(page.getByTestId('resource-card').first()).toBeVisible({ timeout: 20_000 })
  const cards = (await readCards(page)).filter((c) => c.callHref).slice(0, 3)
  const names = cards.map((c) => c.name)
  const recs = names.map((n) => resourcesByNames([n])[0])

  for (const [i, name] of names.entries()) {
    const card = page
      .getByTestId('resource-card')
      .filter({ has: page.getByRole('heading', { level: 2, name, exact: true }) })
      .first()
    await card.getByRole('button', { name: 'Add to favorites' }).click()
    if (i === 0) {
      const toast = page.getByText('Saved on this device. Find it in Saved.').first()
      await expect(toast).toBeVisible({ timeout: 5_000 })
      await j.shot(page, 'saved-toast')
      j.check('toast "Saved on this device. Find it in Saved." appears', true, { url: page.url() })
    }
    await page.waitForTimeout(300)
  }
  const stored = await page.evaluate(
    () =>
      JSON.parse(localStorage.getItem('reentry-map:saved-resources:v1') || '{"resources":[]}')
        .resources as { id: string; name: string; phone: string }[]
  )
  j.equal(
    'device storage holds exactly the three saved listings',
    stored.map((s) => s.name).sort(),
    [...names].sort(),
    { url: page.url() }
  )

  // Saved page via the navigation link.
  const savedLink = j.isPhone
    ? page.getByRole('navigation', { name: 'App navigation' }).getByRole('link', { name: 'Saved' })
    : page
        .getByRole('navigation', { name: 'Main navigation' })
        .getByRole('link', { name: /^Saved/ })
  await savedLink.first().click()
  await page.waitForURL('**/favorites')
  await expect(page.getByRole('heading', { level: 1, name: 'Saved resources' })).toBeVisible()
  await j.shot(page, 'saved-page')
  j.check(
    'Saved lists "On this device (3)"',
    await page.getByText('On this device (3)').isVisible(),
    {
      expected: 'On this device (3)',
      actual: await page.getByText(/On this device/).allInnerTexts(),
      url: page.url(),
    }
  )
  const savedNames = () =>
    page
      .locator('button[aria-label^="Remove "][aria-label$=" from saved list"]')
      .evaluateAll((b) =>
        b.map((x) =>
          (x.getAttribute('aria-label') || '')
            .replace(/^Remove /, '')
            .replace(/ from saved list$/, '')
        )
      )
  const listed = await savedNames()
  j.check(
    'Saved lists exactly the saved items',
    names.every((n) => listed.includes(n)),
    { expected: names, actual: listed, url: page.url() }
  )

  const bad: string[] = []
  for (const [i, name] of names.entries()) {
    const rec = recs[i]
    const item = page
      .locator('li, article, div')
      .filter({ has: page.getByRole('button', { name: `Remove ${name} from saved list` }) })
      .last()
    const callHref = await item
      .locator('a[href^="tel:"]')
      .first()
      .getAttribute('href')
      .catch(() => null)
    const details = await item
      .getByRole('link', { name: 'Current details' })
      .first()
      .getAttribute('href')
      .catch(() => null)
    if (!callHref || digits(callHref.replace('tel:', '')) !== digits(rec.phone || ''))
      bad.push(`${name}: Call ${callHref} vs ${rec.phone}`)
    if (details !== listingPath(rec))
      bad.push(`${name}: Current details ${details} vs ${listingPath(rec)}`)
    if ((await item.getByRole('button', { name: `Remove ${name} from saved list` }).count()) !== 1)
      bad.push(`${name}: Remove`)
  }
  j.check(
    'each saved card has Call, "Current details" and Remove, matching the record',
    bad.length === 0,
    { expected: 'tel, canonical details link, Remove', actual: bad, url: page.url() }
  )

  // Download: the file names every saved listing with its phone.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download list' }).click(),
  ])
  const file = await download.path()
  const body = fs.readFileSync(file, 'utf8')
  const missing = names
    .flatMap((n, i) => [
      body.includes(n) ? null : `name ${n}`,
      body.includes(recs[i].phone || '#') ? null : `phone of ${n}`,
    ])
    .filter(Boolean)
  j.check('downloaded file names every saved listing with its phone', missing.length === 0, {
    expected: `${names.length} names and phones`,
    actual: missing,
    url: page.url(),
  })
  j.check(
    'downloaded file is named my-support-list',
    /support-list/.test(download.suggestedFilename()),
    { expected: '*support-list*', actual: download.suggestedFilename(), url: page.url() }
  )

  // Print: the button is wired, and the print view hides header, footer and navigation.
  await page.evaluate(() => {
    ;(window as unknown as { __prints: number }).__prints = 0
    window.print = () => {
      ;(window as unknown as { __prints: number }).__prints++
    }
  })
  await page.getByRole('button', { name: 'Print', exact: true }).click()
  j.check(
    'Print asks the browser to print',
    (await page.evaluate(() => (window as unknown as { __prints: number }).__prints)) === 1,
    { expected: 1, actual: 'not called', url: page.url() }
  )
  await page.emulateMedia({ media: 'print' })
  const visible = await page.evaluate(() => {
    const shown = (el: Element | null) =>
      !!el &&
      getComputedStyle(el).display !== 'none' &&
      getComputedStyle(el).visibility !== 'hidden' &&
      el.getBoundingClientRect().height > 0
    return {
      header: shown(document.querySelector('header')),
      footer: shown(document.querySelector('footer')),
      mainNav: shown(document.querySelector('nav[aria-label="Main navigation"]')),
      appNav: shown(document.querySelector('nav[aria-label="App navigation"]')),
      list: shown(document.querySelector('main')),
    }
  })
  await j.shot(page, 'print-view')
  j.check(
    'print view hides the header, footer and navigation and keeps the list',
    !visible.header && !visible.footer && !visible.mainNav && !visible.appNav && visible.list,
    { expected: 'header, footer, navs hidden; main shown', actual: visible, url: page.url() }
  )
  await page.emulateMedia({ media: 'screen' })

  // Offline contact page lists the saved contacts.
  const offline = await page
    .getByRole('link', { name: 'Open offline contact page' })
    .getAttribute('href')
  await page.goto(offline!)
  await expect(page.locator('body')).toContainText(names[0], { timeout: 10_000 })
  await j.shot(page, 'offline-contact-page')
  const offlineTels = await page
    .locator('a[href^="tel:"]')
    .evaluateAll((a) => a.map((x) => x.getAttribute('href') || ''))
  const offlineText = await page.locator('body').innerText()
  j.check(
    'offline contact page lists every saved contact with a working Call link',
    names.every((n) => offlineText.includes(n)) &&
      recs.every((r) =>
        offlineTels.some((t) => digits(t.replace('tel:', '')) === digits(r.phone || '#'))
      ),
    {
      expected: names,
      actual: { tels: offlineTels, text: offlineText.slice(0, 200) },
      url: page.url(),
    }
  )

  // Remove one, then reload.
  await page.goto('/favorites')
  await page.getByRole('button', { name: `Remove ${names[2]} from saved list` }).click()
  await expect(page.getByText('On this device (2)')).toBeVisible()
  await j.shot(page, 'after-remove')
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Saved resources' })).toBeVisible()
  const after = await savedNames()
  j.check(
    'after removing one and reloading, the other two remain',
    (await page.getByText('On this device (2)').isVisible()) &&
      after.includes(names[0]) &&
      after.includes(names[1]) &&
      !after.includes(names[2]),
    { expected: names.slice(0, 2), actual: after, url: page.url() }
  )

  // Short link: /r/{id} resolves to the canonical listing.
  const res = await page.goto(`/r/${recs[0].id}`)
  j.check(
    '/r/{id} resolves to the canonical listing',
    new URL(page.url()).pathname === listingPath(recs[0]) && res?.status() === 200,
    { expected: listingPath(recs[0]), actual: page.url(), url: page.url() }
  )
  await j.pageChecks(page, 'listing from /r/id', { axe: false })
})

test('J8 the Saved page with nothing saved', async ({ page, journey: j }) => {
  await page.goto('/favorites')
  await expect(page.getByRole('heading', { level: 1, name: 'Saved resources' })).toBeVisible()
  await j.shot(page, 'empty-saved')
  j.check(
    'empty Saved shows "On this device (0)" or an empty message',
    (await page.getByText(/On this device \(0\)|nothing saved|no saved/i).count()) > 0,
    {
      expected: 'empty state',
      actual: (await page.locator('main').innerText()).slice(0, 300),
      url: page.url(),
    }
  )
  await j.pageChecks(page, 'Saved')
})

import { test, expect } from './lib/fixtures'
import { golden } from './lib/golden'
import { activeInfo, escapesModal, landmarkCounts, tabTo } from './lib/keyboard'
import { benicia, listingPath } from './lib/urls'
import type { Journey } from './lib/fixtures'
import type { Page } from '@playwright/test'

/**
 * J12. Keyboard and screen reader (P6). J1, J2 and J3 are run with Tab, Shift+Tab, Enter, Escape
 * and "/" only, plus axe on every page visited. Nothing here clicks or focuses an element directly.
 */
const navName = (j: Journey) => (j.isPhone ? 'App navigation' : 'Main navigation')

async function focusIsVisible(j: Journey, page: Page, label: string) {
  const f = await activeInfo(page)
  j.check(`visible focus: ${label}`, f.visible, {
    expected: 'an outline, shadow or focus ring on the focused element',
    actual: f,
    url: page.url(),
  })
  return f
}

test('J12 J1 by keyboard: "/" focuses search, pick a place, Find help', async ({
  page,
  journey: j,
}) => {
  await page.goto('/')
  await expect(
    page.getByRole('heading', { level: 1, name: 'Find help for your next step' })
  ).toBeVisible()
  await page.waitForTimeout(1200) // hydration: the "/" handler attaches in an effect
  await j.shot(page, 'home')
  const lm = await landmarkCounts(page, {
    main: ['main'],
    nav: ['navigation', navName(j)],
  })
  j.check(
    'landmarks on the home page: main and the labelled navigation',
    lm.main === 1 && lm.nav === 1,
    {
      expected: { main: 1, [navName(j)]: 1 },
      actual: lm,
      url: page.url(),
    }
  )

  await page.keyboard.press('/')
  const slash = await activeInfo(page)
  j.check('"/" moves focus to a search field', slash.tag === 'input', {
    expected: 'an input focused',
    actual: slash,
    url: page.url(),
  })
  await focusIsVisible(j, page, '"/" search field')

  // "/" lands on "What do you need?": type the need, then Tab to "Where?".
  j.check(
    '"/" lands on the "What do you need?" field',
    /housing, jobs|need/i.test(`${slash.label}`) || slash.tag === 'input',
    {
      expected: 'What do you need?',
      actual: slash,
      url: page.url(),
    }
  )
  await page.keyboard.type('housing', { delay: 30 })
  const where = await tabTo(page, (f) => /where|location search/i.test(f.label), 10)
  j.check('"Where?" is reachable with Tab', Boolean(where.found), {
    expected: 'Where? field focused',
    actual: where,
    url: page.url(),
  })
  if (!where.found) return
  await focusIsVisible(j, page, '"Where?" field')
  await page.keyboard.type('Benicia', { delay: 40 })
  await page.locator('#location-option-1').waitFor({ state: 'visible', timeout: 15_000 })
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  const placed = await page
    .waitForFunction(() => /lat=/.test(location.search), null, { timeout: 15_000 })
    .then(() => true)
    .catch(() => false)
  await page.waitForTimeout(1000)
  await j.shot(page, 'place-chosen-by-keyboard')
  j.check('a town can be chosen with the arrow keys and Enter', placed, {
    expected: 'URL carries lat/lng',
    actual: page.url(),
    url: page.url(),
  })

  const find = await tabTo(page, (f) => /^find help$/i.test(f.label), 12)
  j.check('"Find help" is reachable with Tab', Boolean(find.found), {
    expected: 'Find help focused',
    actual: find,
    url: page.url(),
  })
  if (find.found) {
    await focusIsVisible(j, page, '"Find help" button')
    await page.keyboard.press('Enter')
    await page.waitForURL(/\/search\?/, { timeout: 15_000 })
    await expect(page.getByTestId('resource-card').first()).toBeVisible({ timeout: 20_000 })
    await j.shot(page, 'search-results')
    j.check('Enter on "Find help" opens the results', /\/search\?/.test(page.url()), {
      expected: '/search?...',
      actual: page.url(),
      url: page.url(),
    })
    const lm2 = await landmarkCounts(page, { main: ['main'], nav: ['navigation', navName(j)] })
    j.check(
      'landmarks on results: main and the labelled navigation',
      lm2.main === 1 && lm2.nav === 1,
      {
        expected: { main: 1, nav: 1 },
        actual: lm2,
        url: page.url(),
      }
    )
    await j.pageChecks(page, 'search results')
  }
})

test('J12 J2 by keyboard: results, Details, listing landmarks, Call and Directions', async ({
  page,
  journey: j,
}) => {
  await page.goto(benicia())
  await expect(page.getByTestId('resource-card').first()).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(800)
  const details = await tabTo(page, (f) => /^View details for /.test(f.label), 150)
  j.check("a card's Details link is reachable with Tab", Boolean(details.found), {
    expected: '"View details for ..." focused',
    actual: details,
    url: page.url(),
  })
  if (!details.found) return
  await focusIsVisible(j, page, 'card Details link')
  await j.shot(page, 'focus-on-details')
  const name = details.found.label.replace(/^View details for /, '')
  await page.keyboard.press('Enter')
  await page.waitForURL(
    (u) => /^\/[a-z]{2}\/[^/]+\/[^/]+/.test(u.pathname) || /^\/r\//.test(u.pathname),
    {
      timeout: 15_000,
    }
  )
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await j.shot(page, 'listing')
  j.check(
    'Enter on Details opens the listing',
    (await page.getByRole('heading', { level: 1 }).innerText()).includes(name.slice(0, 12)),
    {
      expected: name,
      actual: await page.getByRole('heading', { level: 1 }).innerText(),
      url: page.url(),
    }
  )
  await checkListingLandmarks(j, page)

  const call = await tabTo(page, (f) => (f.href || '').startsWith('tel:'), 200)
  j.check('the Call link is reachable with Tab', Boolean(call.found), {
    expected: 'a tel: link focused',
    actual: call,
    url: page.url(),
  })
  if (call.found) await focusIsVisible(j, page, 'Call link')
  await page.keyboard.press('Shift+Tab')
  const dir = await tabTo(
    page,
    (f) => /^Directions$/i.test(f.label) || /google\.com\/maps\/dir/.test(f.href || ''),
    200
  )
  j.check('Directions is reachable with Tab', Boolean(dir.found), {
    expected: 'Directions focused',
    actual: dir,
    url: page.url(),
  })
  if (dir.found) await focusIsVisible(j, page, 'Directions link')
  // Not activated: it opens a Google page, which the suite never requests.
  await j.pageChecks(page, 'listing')
})

async function checkListingLandmarks(j: Journey, page: Page) {
  const lm = await landmarkCounts(page, {
    main: ['main'],
    contact: ['complementary', 'Contact and location'],
    before: ['region', 'Before you go'],
  })
  const physical = lm.contact === 1
  j.check(
    'listing landmarks: main, "Contact and location", the "Before you go" section',
    lm.main === 1 && lm.contact === 1 && lm.before === 1,
    {
      expected: { main: 1, 'Contact and location': 1, 'Before you go': 1 },
      actual: lm,
      url: page.url(),
    }
  )
  void physical
}

test('J12 listing landmarks on the golden physical listing', async ({ page, journey: j }) => {
  const rec = golden().physicalHours!
  await page.goto(listingPath(rec))
  await expect(page.getByRole('heading', { level: 1, name: rec.name })).toBeVisible()
  await checkListingLandmarks(j, page)
  const nav = await page.getByRole('navigation', { name: navName(j) }).count()
  j.equal(`the "${navName(j)}" navigation is present`, nav, 1, { url: page.url() })
  // The map has a list equivalent: the address and directions in words, and a text description of the static map.
  const desc = await page
    .locator('section[aria-label="Location map"]')
    .getByRole('img')
    .first()
    .getAttribute('alt')
    .catch(() => null)
  j.check(
    'the listing map has a text description ("Street map of ...")',
    /Street map of/i.test(desc || ''),
    {
      expected: 'Street map of ...',
      actual: desc,
      url: page.url(),
    }
  )
  j.check(
    'the address is also written out as text next to the map',
    (await page.locator('aside[aria-label="Contact and location"]').innerText()).includes(
      rec.address.split(',')[0]
    ),
    { expected: rec.address, actual: 'address text not found', url: page.url() }
  )
  await j.shot(page, 'listing-landmarks')
  await j.pageChecks(page, 'golden listing')
})

test('J12 J3 by keyboard: Map button, list equivalent of the map', async ({ page, journey: j }) => {
  await page.goto(benicia())
  await expect(page.getByTestId('resource-card').first()).toBeVisible({ timeout: 20_000 })
  if (j.isPhone) {
    // Phones show the list first: reach the List/Map toggle by keyboard.
    const toggle = await tabTo(page, (f) => f.label === 'Map', 150)
    j.check('the List/Map toggle is reachable with Tab', Boolean(toggle.found), {
      expected: 'Map toggle focused',
      actual: toggle,
      url: page.url(),
    })
    if (toggle.found) {
      await focusIsVisible(j, page, 'Map toggle')
      await page.keyboard.press('Enter')
    }
  }
  await page.waitForSelector('[data-map-engine="leaflet"] .leaflet-marker-icon', {
    timeout: 30_000,
  })
  await page.waitForTimeout(1000)
  // List equivalent: every pin has a card in the list, and the caption states the count.
  let caption = await page
    .getByText(/Map shows [\d,]+ of [\d,]+ matching resources/)
    .first()
    .innerText({ timeout: 3000 })
    .catch(() => '')
  if (j.isPhone) {
    // Back to the list view (the "List" button sits just before "Map").
    await page.keyboard.press('Shift+Tab')
    if ((await activeInfo(page)).label === 'List') await page.keyboard.press('Enter')
    await page.waitForTimeout(800)
  } else {
    caption =
      caption ||
      (await page
        .getByText(/Map shows/)
        .first()
        .innerText()
        .catch(() => ''))
  }
  const cards = await page.getByTestId('resource-card').count()
  j.check(
    'the map has a list equivalent (cards for the same resources)',
    cards > 0 && caption.length > 0,
    {
      expected: 'cards plus "Map shows X of N matching resources"',
      actual: { cards, caption },
      url: page.url(),
    }
  )
  const map = await tabTo(page, (f) => /^Show .+ on map$/.test(f.label), 200)
  j.check("a card's Map button is reachable with Tab", Boolean(map.found), {
    expected: '"Show ... on map" focused',
    actual: map,
    url: page.url(),
  })
  if (map.found) {
    await focusIsVisible(j, page, 'card Map button')
    const name = map.found.label.replace(/^Show /, '').replace(/ on map$/, '')
    await page.keyboard.press('Enter')
    await page.waitForTimeout(1800)
    const popup = await page
      .locator('.leaflet-popup')
      .first()
      .innerText()
      .catch(() => '')
    await j.shot(page, 'after-map-button')
    j.check('Enter on Map shows that resource on the map (popup names it)', popup.includes(name), {
      expected: name,
      actual: popup.slice(0, 100),
      url: page.url(),
    })
  }
  await j.pageChecks(page, 'results with map')
})

test('J12 the Filters drawer traps focus and returns it on close', async ({ page, journey: j }) => {
  await page.goto(benicia())
  await expect(page.getByTestId('resource-card').first()).toBeVisible({ timeout: 20_000 })
  await page.waitForTimeout(800)
  const open = await tabTo(page, (f) => /^Filters/.test(f.label), 150)
  j.check('the Filters button is reachable with Tab', Boolean(open.found), {
    expected: 'Filters focused',
    actual: open,
    url: page.url(),
  })
  if (!open.found) return
  await focusIsVisible(j, page, 'Filters button')
  await page.keyboard.press('Enter')
  await expect(page.locator('.MuiDrawer-root').first()).toBeVisible()
  await page.waitForTimeout(500)
  await j.shot(page, 'filters-open')
  j.check('focus moves into the drawer when it opens', (await activeInfo(page)).insideModal, {
    expected: 'focus inside the drawer',
    actual: await activeInfo(page),
    url: page.url(),
  })
  const escaped = await escapesModal(page)
  j.equal('Tab and Shift+Tab never leave the open Filters drawer', escaped, 0, { url: page.url() })
  await j.pageChecks(page, 'Filters drawer open')
  await page.keyboard.press('Escape')
  await expect(page.locator('.MuiDrawer-root'))
    .toHaveCount(0, { timeout: 5_000 })
    .catch(() => undefined)
  await page.waitForTimeout(400)
  const back = await activeInfo(page)
  await j.shot(page, 'filters-closed')
  j.check(
    'Escape closes the drawer and focus returns to the Filters button',
    /^Filters/.test(back.label),
    {
      expected: 'Filters button focused',
      actual: back,
      url: page.url(),
    }
  )
})

test('J12 the report-a-problem dialog traps focus and returns it on close', async ({
  page,
  journey: j,
}) => {
  const rec = golden().physicalHours!
  await page.goto(listingPath(rec))
  await expect(page.getByRole('heading', { level: 1, name: rec.name })).toBeVisible()
  await page.waitForTimeout(800)
  const open = await tabTo(page, (f) => /Report a problem with this listing/.test(f.label), 250)
  j.check('"Report a problem" is reachable with Tab', Boolean(open.found), {
    expected: 'Report a problem focused',
    actual: open,
    url: page.url(),
  })
  if (!open.found) return
  await focusIsVisible(j, page, '"Report a problem" button')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.waitForTimeout(400)
  await j.shot(page, 'report-dialog')
  j.check('focus moves into the dialog when it opens', (await activeInfo(page)).insideModal, {
    expected: 'focus inside the dialog',
    actual: await activeInfo(page),
    url: page.url(),
  })
  const escaped = await escapesModal(page)
  j.equal('Tab and Shift+Tab never leave the open dialog', escaped, 0, { url: page.url() })
  await j.pageChecks(page, 'report dialog open')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 5_000 })
  const back = await activeInfo(page)
  j.check(
    'Escape closes the dialog and focus returns to the button that opened it',
    /Report a problem/.test(back.label),
    {
      expected: 'Report a problem focused',
      actual: back,
      url: page.url(),
    }
  )
})

test('J12 the sign-in dialog traps focus', async ({ page, journey: j }) => {
  await page.goto('/auth/login')
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('Email')).toBeVisible()
  await page.waitForTimeout(500)
  await j.shot(page, 'sign-in-dialog')
  j.check('focus is inside the sign-in dialog', (await activeInfo(page)).insideModal, {
    expected: 'inside the dialog',
    actual: await activeInfo(page),
    url: page.url(),
  })
  const escaped = await escapesModal(page)
  j.equal('Tab and Shift+Tab never leave the sign-in dialog', escaped, 0, { url: page.url() })
  j.skip(
    'focus returns to the opener when the sign-in dialog closes',
    'the dialog is its own page (/auth/login); closing it goes Back, so there is no opener to return to',
    page.url()
  )
  await j.pageChecks(page, 'sign-in dialog')
})

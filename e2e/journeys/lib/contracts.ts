import type { Page } from '@playwright/test'
import type { Journey } from './fixtures'
import { resourcesByNames, type DbResource } from './db'
import {
  categoryLabel,
  digits,
  haversineMiles,
  isWideArea,
  listingPath,
  norm,
  serviceAreaHeading,
} from './urls'

/* ---------- results cards ---------- */

export interface CardView {
  name: string
  href: string
  category: string
  addressText: string | null
  distanceMiles: number | null
  callHref: string | null
  callLabel: string | null
  websiteHref: string | null
  detailsHref: string | null
  detailsLabel: string | null
  hasHeart: boolean
  hasMap: boolean
  text: string
  /** Heights of the card's actions, for the 44px touch-target rule. */
  actionHeights: Record<string, number>
}

export async function readCards(page: Page): Promise<CardView[]> {
  return page.locator('[data-testid="resource-card"]').evaluateAll((cards) =>
    cards.map((card) => {
      const q = (sel: string) => card.querySelector(sel) as HTMLElement | null
      const text = (el: Element | null | undefined) =>
        (el?.textContent || '').replace(/\s+/g, ' ').trim()
      const call = q('a[href^="tel:"]')
      const website = [...card.querySelectorAll('a')].find((a) =>
        /^Visit /.test(a.getAttribute('aria-label') || '')
      )
      const details = [...card.querySelectorAll('a')].find((a) =>
        /^View details for /.test(a.getAttribute('aria-label') || '')
      )
      const heart = q(
        'button[aria-label="Add to favorites"], button[aria-label="Remove from favorites"]'
      )
      const map = q('button[aria-label^="Show "][aria-label$=" on map"]')
      const dist = q('[data-testid="resource-distance"]')
      const h = (el: Element | null | undefined) =>
        el ? Math.round(el.getBoundingClientRect().height) : 0
      const addr = q('[data-testid="resource-address"]')
      const miles = dist
        ? Number((text(dist).match(/([\d.,]+)\s*(miles?|mi)/i) || [])[1]?.replace(',', ''))
        : NaN
      return {
        name: text(q('h2')),
        href: q('h2')?.closest('a')?.getAttribute('href') || '',
        category: text(q('[data-testid="category-badge"]')),
        addressText: addr ? text(addr) : null,
        distanceMiles: Number.isFinite(miles) ? miles : null,
        callHref: call?.getAttribute('href') ?? null,
        callLabel: call?.getAttribute('aria-label') ?? null,
        websiteHref: website?.getAttribute('href') ?? null,
        detailsHref: details?.getAttribute('href') ?? null,
        detailsLabel: details?.getAttribute('aria-label') ?? null,
        hasHeart: Boolean(heart),
        hasMap: Boolean(map),
        text: text(card),
        actionHeights: {
          call: h(call),
          details: h(details),
          heart: h(heart),
          map: h(map),
          website: h(website),
        },
      }
    })
  )
}

export interface CardContext {
  /** The visitor's place, when one is set, so distances can be checked. */
  origin?: { lat: number; lng: number }
  url: string
  label: string
  /** The home page's cards have no Map button; the results pages do. */
  mapButtons?: boolean
}

/** Results-card contract: every field comes from the record, never from fixed text. */
export function checkCards(j: Journey, cards: CardView[], ctx: CardContext) {
  const records = resourcesByNames([...new Set(cards.map((c) => c.name))])
  const bad: string[] = []
  const unmatched: string[] = []
  for (const card of cards) {
    const rec = records.find((r) => r.name === card.name && listingPath(r) === card.href)
    if (!rec) {
      unmatched.push(card.name)
      continue
    }
    const fail = (what: string) => bad.push(`${card.name}: ${what}`)
    const physical = (rec.address_type || 'physical') === 'physical'
    if (card.category !== categoryLabel(rec.primary_category))
      fail(`category chip "${card.category}" != "${categoryLabel(rec.primary_category)}"`)
    if (physical) {
      if (!card.addressText?.includes(norm(rec.address)))
        fail(`address "${card.addressText}" lacks "${rec.address}"`)
      if (rec.city && !card.addressText?.includes(rec.city)) fail('address lacks city')
    } else {
      const heading = serviceAreaHeading(rec)
      if (
        card.addressText?.includes('Location details unavailable') &&
        (heading || rec.service_area)
      )
        fail('shows "Location details unavailable" for a listing with a service area')
      if (heading && !card.addressText?.includes(heading))
        fail(`service-area heading "${heading}" missing (shows "${card.addressText}")`)
      if (card.distanceMiles !== null) fail('distance shown for a non-physical listing')
    }
    if (physical && ctx.origin && rec.latitude != null && rec.longitude != null) {
      if (card.distanceMiles === null)
        fail('distance missing for a physical listing with a place set')
      else {
        const expected = haversineMiles(ctx.origin.lat, ctx.origin.lng, rec.latitude, rec.longitude)
        if (Math.abs(expected - card.distanceMiles) > Math.max(0.3, expected * 0.04))
          fail(`distance ${card.distanceMiles} mi vs ${expected.toFixed(1)} mi from the record`)
      }
    }
    if (rec.phone) {
      if (!card.callHref || digits(card.callHref.replace(/^tel:/, '')) !== digits(rec.phone))
        fail(`Call href ${card.callHref} != ${rec.phone}`)
      if (card.callLabel !== `Call ${rec.name}`) fail(`Call label "${card.callLabel}"`)
    } else {
      if (card.callHref) fail('Call shown without a phone on record')
      const site = safeUrl(rec.website)
      if (site && card.websiteHref !== site) fail(`Website action ${card.websiteHref} != ${site}`)
      if (!site && card.websiteHref) fail('Website shown without a valid website')
    }
    if (
      card.detailsLabel !== `View details for ${rec.name}` ||
      card.detailsHref !== listingPath(rec)
    )
      fail(`Details link ${card.detailsHref}`)
    if (!card.hasHeart) fail('no save heart')
    const onMap = rec.latitude != null && rec.longitude != null && !isWideArea(rec)
    if (ctx.mapButtons === false) {
      if (card.hasMap) fail('Map button on a card that has no map beside it')
    } else if (card.hasMap !== onMap)
      fail(
        `Map button ${card.hasMap ? 'shown' : 'missing'} but record ${onMap ? 'has' : 'has no'} map position`
      )
    if ((rec.reentry_focused === true) !== card.text.includes('Built for people with records'))
      fail('reentry badge does not match the record')
    if ((rec.appointment_required === true) !== card.text.includes('Appointment required'))
      fail('appointment note does not match the record')
    if (card.text.includes('Accepts individuals with criminal records')) fail('retired badge shown')
  }
  j.check(`every card meets the card contract (${ctx.label})`, bad.length === 0, {
    expected: `${cards.length} cards match their records`,
    actual: bad.slice(0, 8),
    url: ctx.url,
  })
  j.check(`every card matches a listing in the database (${ctx.label})`, unmatched.length === 0, {
    expected: 'none unmatched',
    actual: unmatched.slice(0, 5),
    url: ctx.url,
  })
  if (j.isPhone) {
    const small: string[] = []
    for (const c of cards)
      for (const [k, v] of Object.entries(c.actionHeights))
        if (v > 0 && v < 44) small.push(`${c.name}: ${k} ${v}px`)
    j.check(`card actions are at least 44px tall (${ctx.label})`, small.length === 0, {
      expected: '>= 44px',
      actual: small.slice(0, 6),
      url: ctx.url,
    })
  }
}

export function checkSortedNearestFirst(j: Journey, cards: CardView[], url: string, label: string) {
  // Sorted within each section: only the physical "Places to visit" cards carry a distance.
  const d = cards.map((c) => c.distanceMiles).filter((x): x is number => x !== null)
  const sorted = d.every((v, i) => i === 0 || v >= d[i - 1] - 0.05)
  j.check(`results sorted nearest first (${label})`, d.length > 0 && sorted, {
    expected: 'ascending distances',
    actual: d.slice(0, 12),
    url,
  })
}

export function safeUrl(v: string | null | undefined): string | null {
  if (!v) return null
  try {
    const t = v.trim()
    const u = new URL(t)
    return u.protocol === 'http:' || u.protocol === 'https:' ? t : null
  } catch {
    return null
  }
}

/* ---------- listing page ---------- */

function reviewDate(value: string | null, tz: string): string | null {
  if (!value) return null
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return null
  const o: Intl.DateTimeFormatOptions = {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: tz,
  }
  try {
    return d.toLocaleDateString('en-US', o)
  } catch {
    return d.toLocaleDateString('en-US', { ...o, timeZone: 'UTC' })
  }
}

/** The review sentence the listing must show. */
export function expectedReviewLine(rec: DbResource): string {
  if (rec.ai_last_verified)
    return 'Public-information checks do not confirm current openings or eligibility for you.'
  const date =
    reviewDate(rec.last_verified_at, rec.timezone || 'UTC') || reviewDate(rec.verified_date, 'UTC')
  return date
    ? `Listing reviewed ${date}.`
    : 'Check date unavailable. Contact the organization to confirm current details.'
}

/**
 * Listing contract (all types) against the open listing page. The text rules are a copy of the
 * proven publication-gate checks (verify_mobile_batch.cjs: verifyText, verifyContact, directionTarget).
 */
export async function checkListingPage(j: Journey, page: Page, rec: DbResource, label: string) {
  const url = page.url()
  const article = page.locator('article').first()
  const text = norm(await article.innerText())
  const has = (v: string) => text.includes(norm(v))
  const fails: string[] = []
  const f = (c: boolean, what: string) => {
    if (!c) fails.push(what)
  }

  const h1 = await page.getByRole('heading', { level: 1 }).allInnerTexts()
  j.check(
    `one H1 equal to the name (${label})`,
    h1.length === 1 && norm(h1[0]) === norm(rec.name),
    { expected: rec.name, actual: h1, url }
  )
  f(has(categoryLabel(rec.primary_category)), 'category')
  if (rec.description) f(has(rec.description), 'description')
  for (const s of rec.services_offered || []) f(has(s), `service "${s}"`)
  f(text.includes('Who can use this service'), 'Who can use heading')
  f(
    has(
      rec.eligibility_requirements ||
        'Eligibility details have not been provided. Contact the organization to check.'
    ),
    'Who can use text'
  )
  f(text.includes('Cost and fees'), 'Cost heading')
  f(has(rec.fees?.trim() || 'Call to ask about costs and fees.'), 'Cost text')
  const docs = (rec.required_documents || []).filter((d) => d && d.trim())
  if (docs.length) docs.forEach((d) => f(has(d), `document "${d}"`))
  else f(has('Call to ask which documents to bring.'), 'Documents fallback')
  f(text.includes('Documents to bring'), 'Documents heading')
  f(
    text.includes('Record-related restrictions') === Boolean(rec.record_restrictions?.trim()),
    'Record-related restrictions presence'
  )
  if (rec.record_restrictions?.trim())
    f(has(rec.record_restrictions.trim()), 'restriction text verbatim')
  if (!rec.hours)
    f(has('Hours have not been confirmed. Contact before visiting.'), 'hours fallback')
  else if (typeof rec.hours === 'string') f(has(rec.hours), 'hours text')
  else
    for (const [day, v] of Object.entries(rec.hours))
      f(text.toLowerCase().includes(norm(`${day}: ${v}`).toLowerCase()), `hours ${day}`)
  f(
    has(
      rec.appointment_required
        ? 'Appointment required. Contact this organization to arrange a visit.'
        : 'Ask about appointments, eligibility, and availability before visiting.'
    ),
    'appointment sentence'
  )
  f(has('Built for people with records') === (rec.reentry_focused === true), 'reentry badge')
  f(!has('Accepts individuals with criminal records'), 'retired badge absent')
  f(!/\b(weekday|year)\s*:/i.test(text), 'no leaked hours keys')
  f(has(expectedReviewLine(rec)), `review line "${expectedReviewLine(rec)}"`)
  f(text.includes('Report a problem with this listing'), 'report link')
  if (rec.city) f(has(`More help in ${rec.city}`), 'More help in city')
  j.check(`listing text matches the record (${label})`, fails.length === 0, {
    expected: 'every field as recorded',
    actual: fails.slice(0, 10),
    url,
  })

  // Contact actions.
  const aside = page.locator('aside[aria-label="Contact and location"]')
  const contactFails: string[] = []
  const tels = await aside
    .locator('a[href^="tel:"]')
    .evaluateAll((a) => a.map((x) => x.getAttribute('href')))
  if (rec.phone) {
    if (
      !tels.length ||
      !tels.every((t) => digits((t || '').replace(/^tel:/, '')) === digits(rec.phone!))
    )
      contactFails.push(`tel ${JSON.stringify(tels)}`)
    const call = aside.getByRole('link', { name: `Call ${rec.name} at ${rec.phone}`, exact: true })
    if ((await call.count()) !== 1) contactFails.push('Call link label')
    else {
      const box = await call.boundingBox()
      if (!box || box.height < 44) contactFails.push(`Call height ${box?.height}`)
    }
  } else if (tels.length) contactFails.push('tel link without a phone on record')
  const site = safeUrl(rec.website)
  const siteLinks = await aside
    .getByRole('link', { name: 'Website', exact: true })
    .evaluateAll((a) => a.map((x) => (x as HTMLAnchorElement).href))
  if (site) {
    if (siteLinks.length !== 1 || siteLinks[0] !== new URL(site).href)
      contactFails.push(`Website ${JSON.stringify(siteLinks)} != ${site}`)
  } else if (siteLinks.length) contactFails.push('Website link without a valid website')
  const mails = await aside
    .locator('a[href^="mailto:"]')
    .evaluateAll((a) => a.map((x) => x.getAttribute('href')))
  if (rec.email) {
    if (!mails.length || !mails.every((m) => m === `mailto:${rec.email}`))
      contactFails.push(`mailto ${JSON.stringify(mails)}`)
  } else if (mails.length) contactFails.push('mailto without an email on record')
  j.check(`contact actions match the record (${label})`, contactFails.length === 0, {
    expected: 'tel, website, email as recorded',
    actual: contactFails,
    url,
  })

  // Page head: canonical (path), title, description, Open Graph image. After a client-side
  // navigation Next.js swaps the head a moment after the title, so wait (up to 5 s) for the
  // canonical to settle; a canonical that never updates still fails below.
  await page
    .waitForFunction(
      (path) => {
        const href = document.querySelector('link[rel=canonical]')?.getAttribute('href') || ''
        try {
          return new URL(href, location.href).pathname === path
        } catch {
          return false
        }
      },
      listingPath(rec),
      { timeout: 5000 }
    )
    .catch(() => undefined)
  const head = await page.evaluate(() => ({
    canonical: document.querySelector('link[rel=canonical]')?.getAttribute('href') || '',
    title: document.title,
    description: document.querySelector('meta[name=description]')?.getAttribute('content') || '',
    og: document.querySelector('meta[property="og:image"]')?.getAttribute('content') || '',
  }))
  const canonicalPath = head.canonical ? new URL(head.canonical).pathname : ''
  j.check(
    `canonical, title, description and Open Graph image present (${label})`,
    canonicalPath === listingPath(rec) &&
      head.title.includes(rec.name.slice(0, 20)) &&
      head.description.length > 0 &&
      head.og.length > 0,
    {
      expected: { canonicalPath: listingPath(rec), title: `contains ${rec.name.slice(0, 20)}` },
      actual: {
        canonicalPath,
        title: head.title,
        description: head.description.length,
        og: head.og.slice(0, 60),
      },
      url,
    }
  )

  // Physical extras and the non-physical rules.
  const physical = (rec.address_type || 'physical') === 'physical'
  const directions = await aside
    .getByRole('link', { name: 'Directions', exact: true })
    .evaluateAll((a) => a.map((x) => (x as HTMLAnchorElement).href))
  const locSection = page.locator('section[aria-label="Location map"]')
  const addressText = norm(
    await locSection
      .locator('address')
      .innerText()
      .catch(() => '')
  )
  if (physical) {
    const want =
      rec.latitude != null && rec.longitude != null
        ? `https://www.google.com/maps/dir/?api=1&destination=${rec.latitude},${rec.longitude}`
        : null
    const locFails: string[] = []
    if (!addressText.includes(norm(rec.address))) locFails.push('street address missing')
    if (want) {
      if (directions.length !== 1 || directions[0] !== want)
        locFails.push(`Directions ${JSON.stringify(directions)} != ${want}`)
    } else if (directions.length !== 1) locFails.push('Directions link missing')
    const img = locSection.locator('img[alt^="Street map of"]')
    if ((await img.count()) < 1) locFails.push('free static map "Street map of ..." image missing')
    else {
      const src = await img.first().getAttribute('src')
      if (!src?.includes(`/api/resources/${rec.id}/map-image`))
        locFails.push(`static map src ${src}`)
    }
    if ((await locSection.getByRole('button', { name: /explore map/i }).count()) < 1)
      locFails.push('"Explore map" missing')
    j.check(`physical: address, Directions and free map (${label})`, locFails.length === 0, {
      expected: 'address, directions to reviewed coordinates, static map, Explore map',
      actual: locFails,
      url,
    })
  } else {
    const heading = serviceAreaHeading(rec)
    const h = norm(
      await locSection
        .locator('h2')
        .first()
        .innerText()
        .catch(() => '')
    )
    const fails2: string[] = []
    if (directions.length) fails2.push('Directions link on a non-physical listing')
    if (h !== heading) fails2.push(`heading "${h}" != "${heading}"`)
    j.check(`non-physical: no Directions, heading matches type (${label})`, fails2.length === 0, {
      expected: heading,
      actual: fails2.length ? fails2 : h,
      url,
    })
  }
  return { text, head }
}

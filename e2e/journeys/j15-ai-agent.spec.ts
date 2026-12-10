/* eslint-disable @typescript-eslint/no-explicit-any -- endpoint JSON is checked field by field */
import type { APIResponse } from '@playwright/test'
import { apiTest as test } from './lib/fixtures'
import type { Journey } from './lib/fixtures'
import { activeCount, query, type DbResource } from './lib/db'
import { golden } from './lib/golden'
import {
  AGENTS,
  type Agent,
  dataGet,
  htmlText,
  jsonLd,
  objectAround,
  robotsRules,
} from './lib/http'
import { benicia, categoryLabel, digits, listingPath, norm, serviceAreaHeading } from './lib/urls'
import { expectedReviewLine } from './lib/contracts'

/**
 * J15. An AI agent researches on someone's behalf (P9). Plain HTTP, no JavaScript. The
 * access probes use real agent user agents. The content checks identify themselves as QA.
 * Checks for machine-readable endpoints mark a missing endpoint as pendingSpec.
 */
test.describe.configure({ mode: 'default' }) // one worker for the file: /data/ is rate limited per client
const CANON = 'https://reentrymap.org'
const TAG = { tag: '@desktop-only' }
const H = (agent?: Agent) => ({
  'User-Agent': agent?.ua ?? 'ReentryMap-Journey/1.0',
  Accept: 'text/html,application/json;q=0.9,*/*;q=0.8',
})

function checkHttp200(j: Journey, response: APIResponse, path: string): boolean {
  const status = response.status()
  j.check(`${path}: HTTP 200 without JavaScript`, status === 200, {
    expected: 200,
    actual: status,
    url: path,
  })
  return status === 200
}

const goldenList = (): DbResource[] => {
  const g = golden()
  const seen = new Set<string>()
  return (
    [
      g.physicalHours,
      g.physicalNoHours,
      g.appointment,
      g.reentry,
      g.restricted,
      g.email,
      g.documents,
      g.spanish,
      g.regional,
      g.hotline,
      g.confidential,
      g.mobile,
      g.online,
    ].filter(Boolean) as DbResource[]
  ).filter((r) => !seen.has(r.id) && seen.add(r.id))
}
const sortedJson = (o: unknown): string =>
  JSON.stringify(
    Object.fromEntries(
      Object.entries((o ?? {}) as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))
    )
  )
const simpleHours = (h: DbResource['hours']): h is Record<string, string> =>
  !!h &&
  typeof h === 'object' &&
  Object.values(h).every((v) =>
    /^(\d{1,2}:\d{2} [AP]M - \d{1,2}:\d{2} [AP]M|Closed)$/i.test(v.trim())
  )
const lastReviewed = (r: DbResource): string | null => {
  const v = r.last_verified_at
  if (!v) return null
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: r.timezone || 'UTC',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(v))
  } catch {
    return null
  }
}

/* ---------------- discovery ---------------- */

test(
  'J15 robots.txt lets the main agents in and keeps them out of private paths',
  TAG,
  async ({ request, journey: j }) => {
    const res = await request.get('/robots.txt', { headers: H() })
    const body = await res.text()
    j.check(
      'robots.txt is HTTP 200 text',
      res.status() === 200 && /text\/plain/.test(res.headers()['content-type'] || ''),
      {
        expected: '200 text/plain',
        actual: `${res.status()} ${res.headers()['content-type']}`,
        url: '/robots.txt',
      }
    )
    if (res.status() !== 200) return
    for (const a of AGENTS) {
      const r = robotsRules(body, a.token)
      const open = [
        '/',
        '/ca/oakland',
        '/ca/oakland/211-bay-area',
        '/r/x',
        '/llms.txt',
        '/data/listings/x.json',
      ].filter((p) => !r.allowed(p))
      const closed = ['/api/', '/admin/', '/auth/', '/profile/', '/my-suggestions/'].filter((p) =>
        r.allowed(p)
      )
      j.check(`${a.name} may read the site and listings`, open.length === 0, {
        expected: 'allowed',
        actual: `blocked: ${open.join(', ')}`,
        url: '/robots.txt',
      })
      j.check(`${a.name} is kept out of /api, /admin and the account pages`, closed.length === 0, {
        expected: 'disallowed',
        actual: `allowed: ${closed.join(', ')}`,
        url: '/robots.txt',
      })
    }
    j.check(
      'robots.txt names the sitemap',
      /Sitemap:\s*https:\/\/reentrymap\.org\/sitemap\.xml/i.test(body),
      {
        expected: 'Sitemap: https://reentrymap.org/sitemap.xml',
        actual: body.slice(-120),
        url: '/robots.txt',
      }
    )
  }
)

test(
  'J15 the sitemap is valid and lists every active listing',
  TAG,
  async ({ request, journey: j }) => {
    const res = await request.get('/sitemap.xml', { headers: H() })
    const xml = await res.text()
    j.check(
      'sitemap is HTTP 200 XML',
      res.status() === 200 && /xml/.test(res.headers()['content-type'] || ''),
      {
        expected: '200 xml',
        actual: `${res.status()} ${res.headers()['content-type']}`,
        url: '/sitemap.xml',
      }
    )
    if (res.status() !== 200) return
    const wellFormed =
      /^<\?xml[^>]*\?>\s*<urlset[^>]*>[\s\S]*<\/urlset>\s*$/.test(xml) &&
      (xml.match(/<url>/g) || []).length === (xml.match(/<\/url>/g) || []).length
    j.check('sitemap is well-formed (urlset, balanced url elements)', wellFormed, {
      expected: 'valid urlset',
      actual: xml.slice(0, 120),
      url: '/sitemap.xml',
    })
    const entries = [...xml.matchAll(/<url>\s*<loc>([^<]+)<\/loc>([\s\S]*?)<\/url>/g)].map((m) => ({
      loc: m[1],
      lastmod: /<lastmod>/.test(m[2]),
    }))
    const locs = new Set(entries.map((e) => e.loc))
    const all = query<{
      id: string
      name: string
      city: string | null
      state: string | null
      slug: string | null
    }>(`select id, name, city, state, slug from resources where status = 'active'`)
    const want = all.map((r) => CANON + listingPath(r))
    const missing = want.filter((u) => !locs.has(u))
    j.check(
      `every active listing's canonical URL is in the sitemap (${activeCount()} active)`,
      missing.length === 0,
      {
        expected: `${want.length} listing URLs`,
        actual: `${missing.length} missing, e.g. ${missing.slice(0, 3).join(' ')}`,
        url: '/sitemap.xml',
      }
    )
    const listingEntries = entries.filter((e) => want.includes(e.loc))
    const noMod = listingEntries.filter((e) => !e.lastmod).length
    j.check('every listing URL has a lastmod', noMod === 0, {
      expected: 'lastmod on all',
      actual: `${noMod} of ${listingEntries.length} lack lastmod`,
      url: '/sitemap.xml',
    })
    j.check(
      'every URL uses the canonical host https://reentrymap.org',
      entries.every((e) => e.loc.startsWith(CANON)),
      {
        expected: CANON,
        actual: entries.find((e) => !e.loc.startsWith(CANON))?.loc,
        url: '/sitemap.xml',
      }
    )
  }
)

test('J15 /llms.txt explains the site', TAG, async ({ request, journey: j }) => {
  const res = await request.get('/llms.txt', { headers: H() })
  const body = await res.text()
  const pend = res.status() === 404
  j.check(
    '/llms.txt is HTTP 200 text/plain',
    res.status() === 200 && /text\/plain/.test(res.headers()['content-type'] || ''),
    {
      expected: '200 text/plain',
      actual: `${res.status()} ${res.headers()['content-type']}`,
      url: '/llms.txt',
      pendingSpec: pend,
    }
  )
  if (res.status() !== 200) return
  for (const s of [
    'https://reentrymap.org/sitemap.xml',
    '/data/listings/',
    '/data/resources.json',
  ]) {
    j.check(`/llms.txt mentions ${s}`, body.includes(s), {
      expected: s,
      actual: 'missing',
      url: '/llms.txt',
    })
  }
  for (const s of [
    /contact the\s+organization before traveling/i,
    /confidential/i,
    /last reviewed|reviewed/i,
  ]) {
    j.check(`/llms.txt keeps the caveat ${s}`, s.test(body), {
      expected: String(s),
      actual: 'missing',
      url: '/llms.txt',
    })
  }
})

/* ---------------- no-JavaScript reading ---------------- */

function plainFacts(j: Journey, text: string, r: DbResource, url: string, label: string) {
  const fails: string[] = []
  const has = (v: string) => text.includes(norm(v))
  const f = (c: boolean, w: string) => c || fails.push(w)
  f(has(r.name), 'name')
  f(has(categoryLabel(r.primary_category)), 'category')
  if (r.phone) f(has(r.phone), 'phone')
  if (r.description) f(has(r.description), 'description')
  for (const s of r.services_offered || []) f(has(s), `service ${s}`)
  if ((r.address_type || 'physical') === 'physical')
    f(has(r.address) && has(r.city || ''), 'street address')
  else {
    f(has(serviceAreaHeading(r) || ''), 'service-area heading')
    for (const v of r.service_area?.values || []) f(has(v), `service area ${v}`)
  }
  f(
    has(
      r.eligibility_requirements ||
        'Eligibility details have not been provided. Contact the organization to check.'
    ),
    'eligibility'
  )
  f(has(r.fees?.trim() || 'Call to ask about costs and fees.'), 'fees')
  const docs = (r.required_documents || []).filter(Boolean)
  if (docs.length) docs.forEach((d) => f(has(d), `document ${d}`))
  else f(has('Call to ask which documents to bring.'), 'documents fallback')
  f(
    text.includes('Record-related restrictions') === Boolean(r.record_restrictions?.trim()),
    'restrictions presence'
  )
  if (r.record_restrictions?.trim()) f(has(r.record_restrictions.trim()), 'restriction text')
  if (!r.hours) f(has('Hours have not been confirmed. Contact before visiting.'), 'hours fallback')
  else if (typeof r.hours === 'string') f(has(r.hours), 'hours')
  else
    for (const [d, v] of Object.entries(r.hours))
      f(text.toLowerCase().includes(norm(`${d}: ${v}`).toLowerCase()), `hours ${d}`)
  f(
    has(
      r.appointment_required
        ? 'Appointment required. Contact this organization to arrange a visit.'
        : 'Ask about appointments, eligibility, and availability before visiting.'
    ),
    'appointment'
  )
  f(has(expectedReviewLine(r)), 'review line')
  j.check(`${label}: every required fact is in the plain HTML`, fails.length === 0, {
    expected: 'all facts',
    actual: fails.slice(0, 8),
    url,
  })
}

test(
  'J15 listings give every fact in plain HTML, with stable addresses',
  TAG,
  async ({ request, journey: j }) => {
    for (const r of goldenList()) {
      const path = listingPath(r)
      const res = await request.get(path, { headers: H(), maxRedirects: 0 })
      if (!checkHttp200(j, res, path)) continue
      const html = await res.text()
      plainFacts(j, htmlText(html), r, path, `${r.address_type} listing`)
      const canonical = html.match(/<link rel="canonical" href="([^"]+)"/)?.[1]
      j.check(`${path}: canonical is self-referencing`, canonical === CANON + path, {
        expected: CANON + path,
        actual: canonical,
        url: path,
      })
      // Alternate machine-readable links (absolute production URLs; the path is what matters).
      const alts = [...html.matchAll(/<link rel="alternate" type="([^"]+)" href="([^"]+)"/g)].map(
        (m) => ({ type: m[1], path: new URL(m[2], CANON).pathname })
      )
      for (const [type, ext] of [
        ['application/json', 'json'],
        ['text/markdown', 'md'],
      ] as const) {
        j.check(
          `${path}: <link rel="alternate" type="${type}"> to /data/listings/{id}.${ext}`,
          alts.some((a) => a.type === type && a.path === `/data/listings/${r.id}.${ext}`),
          {
            expected: `/data/listings/${r.id}.${ext}`,
            actual: alts,
            url: path,
            pendingSpec: alts.length === 0,
          }
        )
      }
      j.check(`${path}: no leaked raw keys`, !/\b(weekday|year)\s*:/i.test(htmlText(html)), {
        expected: 'none',
        actual: 'leak',
        url: path,
      })
    }
  }
)

test(
  'J15 results and place pages list each card in plain HTML',
  TAG,
  async ({ request, journey: j }) => {
    for (const path of ['/ca/oakland', benicia(), '/ca/oakland/category/food']) {
      const res = await request.get(path, { headers: H() })
      if (!checkHttp200(j, res, path)) continue
      const html = await res.text()
      const chunks = html.split('data-testid="resource-card"').slice(1)
      const bad: string[] = []
      const hrefs: string[] = []
      for (const c of chunks) {
        const name = htmlText(c.match(/<h2[^>]*>([\s\S]*?)<\/h2>/)?.[1] || '')
        const href = c.match(/<a[^>]*href="(\/[^"]+)"/)?.[1] || ''
        const tel = c.match(/href="tel:([^"]+)"/)?.[1]
        hrefs.push(href)
        if (!name || !href) bad.push(`${name || '?'}: name or link missing`)
        else if (!tel && !/Visit /.test(c)) bad.push(`${name}: no phone or website`)
      }
      j.check(
        `${path}: ${chunks.length} cards each show name, canonical link and phone in HTML`,
        chunks.length > 0 && bad.length === 0,
        { expected: 'every card', actual: bad.slice(0, 5), url: path }
      )
      const lists = jsonLd(html).filter(
        (n) => (n as { '@type'?: string })['@type'] === 'ItemList'
      ) as { itemListElement?: { url?: string; item?: { '@id'?: string; url?: string } }[] }[]
      const urls = (lists[0]?.itemListElement || []).map(
        (e) => e.item?.['@id'] || e.url || e.item?.url || ''
      )
      // Place pages (city, category) carry an ItemList; search results (/resources) need not:
      // agents get those as JSON from /data/resources.json.
      if (path.startsWith('/resources')) continue
      j.check(
        `${path}: JSON-LD ItemList of canonical listing URLs`,
        urls.length > 0 &&
          urls.every((u) =>
            /^https:\/\/reentrymap\.org\/([a-z]{2}\/[^/]+\/[^/#]+|r\/[0-9a-f-]{36})(#listing)?$/.test(
              u
            )
          ),
        {
          expected: 'ItemList of absolute listing URLs',
          actual: lists.length ? urls.slice(0, 3) : 'no ItemList',
          url: path,
        }
      )
    }
  }
)

/* ---------------- structured data matches the record ---------------- */

type Node = Record<string, unknown>
test('J15 JSON-LD matches the record', TAG, async ({ request, journey: j }) => {
  for (const r of goldenList()) {
    const path = listingPath(r)
    const response = await request.get(path, { headers: H() })
    if (!checkHttp200(j, response, path)) continue
    const html = await response.text()
    const nodes = jsonLd(html) as Node[]
    const entity = nodes.find(
      (n) => typeof n['@id'] === 'string' && (n['@id'] as string).endsWith('#listing')
    )
    const page = nodes.find((n) => n['@type'] === 'WebPage')
    const physical = (r.address_type || 'physical') === 'physical'
    const fails: string[] = []
    if (!entity) {
      j.check(`${path}: JSON-LD entity with @id = canonical#listing`, false, {
        expected: `${CANON}${path}#listing`,
        actual: nodes.map((n) => `${n['@type']}`),
        url: path,
        pendingSpec: true,
      })
      continue
    }
    const f = (c: boolean, w: string) => c || fails.push(w)
    f(entity['@id'] === `${CANON}${path}#listing`, '@id')
    f(
      ['LocalBusiness', 'MedicalBusiness', 'Service'].includes(String(entity['@type'])),
      `@type ${entity['@type']}`
    )
    f(entity.name === r.name, 'name')
    if (r.phone)
      f(digits(String(entity.telephone || '')) === digits(r.phone), `telephone ${entity.telephone}`)
    if (r.website) f(entity.url === r.website.trim(), `website url ${entity.url}`)
    if (r.email) f(entity.email === r.email, `email ${entity.email}`)
    const langs = (
      physical
        ? entity.knowsLanguage
        : ((entity.provider as Node | undefined)?.knowsLanguage ?? entity.knowsLanguage)
    ) as string[] | undefined
    if (r.languages?.length)
      f(
        JSON.stringify([...(langs || [])].sort()) === JSON.stringify([...r.languages].sort()),
        `languages ${JSON.stringify(langs)}`
      )
    const addr = entity.address as Node | undefined
    const geo = entity.geo as Node | undefined
    if (physical) {
      f(addr?.streetAddress === r.address, `streetAddress ${addr?.streetAddress}`)
      if (r.latitude != null)
        f(geo?.latitude === r.latitude && geo?.longitude === r.longitude, 'geo')
    } else {
      f(!addr?.streetAddress, 'streetAddress on a non-physical listing')
      f(!geo, 'geo on a non-physical listing')
      if (r.address_type !== 'confidential')
        for (const v of r.service_area?.values || [])
          f(JSON.stringify(entity.areaServed ?? '').includes(v), `areaServed lacks ${v}`)
    }
    if (simpleHours(r.hours)) {
      const spec = (entity.openingHoursSpecification || []) as Node[]
      const days = spec
        .map((s) => String(s.dayOfWeek).replace('https://schema.org/', '').toLowerCase())
        .sort()
      const want = Object.entries(r.hours)
        .filter(([, v]) => !/closed/i.test(v))
        .map(([d]) => d.toLowerCase())
        .sort()
      f(
        JSON.stringify(days) === JSON.stringify(want),
        `openingHoursSpecification days ${JSON.stringify(days)} vs ${JSON.stringify(want)}`
      )
    }
    f(!!page && page.url === `${CANON}${path}`, 'WebPage url = canonical')
    f(
      !!page && (page.mainEntity as Node | undefined)?.['@id'] === `${CANON}${path}#listing`,
      'WebPage mainEntity'
    )
    const reviewed = lastReviewed(r)
    if (reviewed && !r.ai_last_verified)
      f(page?.lastReviewed === reviewed, `lastReviewed ${page?.lastReviewed} vs ${reviewed}`)
    else
      f(
        page?.lastReviewed === undefined,
        `lastReviewed present without a review date: ${page?.lastReviewed}`
      )
    j.check(`${path} (${r.address_type}): JSON-LD matches the record`, fails.length === 0, {
      expected: 'name, phone, url, website, email, hours, languages, area, review date',
      actual: fails.slice(0, 6),
      url: path,
    })
  }
})

test(
  'J15 a confidential listing reveals no location anywhere',
  TAG,
  async ({ request, journey: j }) => {
    const r = golden().confidential
    test.skip(!r, 'no confidential listing')
    const path = listingPath(r!)
    const response = await request.get(path, { headers: H() })
    if (!checkHttp200(j, response, path)) return
    const html = await response.text()
    const flat = html.replace(/\\"/g, '"')
    const leaks: string[] = []
    const coords = query<{ latitude: number | null; longitude: number | null }>(
      `select latitude, longitude from resources where id = (:'p'::json->>0)::uuid`,
      [r!.id]
    )[0]
    for (const n of [coords.latitude, coords.longitude])
      if (n != null && html.includes(String(n))) leaks.push(`coordinate ${n} in listing page`)
    if (/"latitude"\s*:\s*-?\d/.test(flat) || /"longitude"\s*:\s*-?\d/.test(flat))
      leaks.push('latitude/longitude value in the page data')
    if (/"geo"\s*:/.test(flat) || /streetAddress/.test(flat))
      leaks.push('geo or streetAddress in structured data')
    // Results pages that include it.
    const city = r!.city!
    const state = r!.state!
    const cityPath = `/${state.toLowerCase()}/${city.toLowerCase().replace(/\s+/g, '-')}`
    const res = await request.get(cityPath, { headers: H() })
    if (!checkHttp200(j, res, cityPath)) return
    const cityHtml = (await res.text()).replace(/\\"/g, '"')
    const cityHas = cityHtml.includes(r!.name)
    if (cityHas) {
      if (coords.latitude != null && cityHtml.includes(String(coords.latitude)))
        leaks.push('stored coordinate in the city page')
      // The listing's own object in the page data: every "id" occurrence, then the object around it.
      let at = cityHtml.indexOf(`"id":"${r!.id}"`)
      while (at >= 0) {
        const obj = objectAround(cityHtml, at)
        if (/"(latitude|longitude)"\s*:\s*-?\d/.test(obj))
          leaks.push('latitude/longitude value in the listing object of the city page data')
        at = cityHtml.indexOf(`"id":"${r!.id}"`, at + 10)
      }
    }
    j.check(
      'no coordinates, geo or address for a confidential listing in its page or a results page that includes it (B119)',
      leaks.length === 0,
      { expected: 'none', actual: leaks, url: path }
    )
    const data = await dataGet(request, `/data/listings/${r!.id}.json`, H())
    if (data.status() === 200) {
      const body = await data.json()
      const bad = [
        body.location?.point !== null && 'point',
        body.location?.address !== null && 'address',
        body.location?.zip !== null && 'zip',
      ].filter(Boolean)
      j.check('confidential listing JSON has no address, point or zip', bad.length === 0, {
        expected: 'address, point, zip = null',
        actual: bad,
        url: `/data/listings/${r!.id}.json`,
        pendingSpec: true,
      })
    } else
      j.check('confidential listing JSON is served', false, {
        expected: 200,
        actual: data.status(),
        url: `/data/listings/${r!.id}.json`,
        pendingSpec: data.status() === 404,
      })
  }
)

/* ---------------- machine-readable endpoints ---------------- */

const KEYS = [
  'id',
  'name',
  'url',
  'shortUrl',
  'primaryCategory',
  'categories',
  'description',
  'servicesOffered',
  'location',
  'contact',
  'hours',
  'appointmentRequired',
  'eligibility',
  'requiredDocuments',
  'fees',
  'recordRestrictions',
  'builtForPeopleWithRecords',
  'languages',
  'lastReviewed',
  'caveat',
  'source',
]
test(
  'J15 /data/listings/{id}.json and .md match the record',
  TAG,
  async ({ request, journey: j }) => {
    for (const r of goldenList()) {
      const url = `/data/listings/${r.id}.json`
      const res = await dataGet(request, url, H())
      const pend = res.status() === 404
      if (res.status() !== 200) {
        j.check(`${url}: HTTP 200 JSON`, false, {
          expected: 200,
          actual: res.status(),
          url,
          pendingSpec: pend,
        })
        continue
      }
      const b = (await res.json()) as Record<string, any>
      const fails: string[] = []
      const f = (c: boolean, w: string) => c || fails.push(w)
      f(/json/.test(res.headers()['content-type'] || ''), 'content-type')
      for (const k of KEYS) f(k in b, `missing key ${k}`)
      f(b.id === r.id && b.name === r.name, 'id/name')
      f(b.url === CANON + listingPath(r), `url ${b.url}`)
      f(b.shortUrl === `${CANON}/r/${r.id}`, `shortUrl ${b.shortUrl}`)
      f(
        b.primaryCategory === r.primary_category &&
          JSON.stringify(b.categories) === JSON.stringify(r.categories ?? []),
        'categories'
      )
      f((b.description ?? null) === (r.description ?? null), 'description')
      f(
        JSON.stringify(b.servicesOffered ?? []) === JSON.stringify(r.services_offered ?? []),
        'servicesOffered'
      )
      const physical = (r.address_type || 'physical') === 'physical'
      f(b.location?.type === (r.address_type || 'physical'), `location.type ${b.location?.type}`)
      f(
        physical ? b.location?.address === r.address : b.location?.address === null,
        'location.address only for physical'
      )
      f(
        physical
          ? r.latitude == null
            ? b.location?.point === null
            : b.location?.point?.latitude === r.latitude &&
              b.location?.point?.longitude === r.longitude
          : b.location?.point === null,
        'location.point only for physical'
      )
      if (r.address_type === 'confidential') f(b.location?.zip === null, 'confidential zip null')
      f(
        JSON.stringify(b.location?.serviceArea ?? null) ===
          JSON.stringify(physical ? null : (r.service_area ?? null)) || physical,
        'serviceArea'
      )
      f(
        (b.contact?.phone ?? null) === (r.phone ?? null) &&
          (b.contact?.email ?? null) === (r.email ?? null),
        'contact phone/email'
      )
      f((b.contact?.website ?? null) === (r.website?.trim() || null), 'contact website')
      if (r.hours && typeof r.hours === 'object')
        f(
          sortedJson(b.hours?.byDay) === sortedJson(r.hours) && b.hours?.confirmed === true,
          'hours.byDay'
        )
      else if (typeof r.hours === 'string')
        f(b.hours?.text === r.hours && b.hours?.confirmed === true, 'hours.text')
      else
        f(
          b.hours?.byDay === null && b.hours?.text === null && b.hours?.confirmed === false,
          'hours unconfirmed'
        )
      f((b.appointmentRequired ?? null) === (r.appointment_required ?? null), 'appointmentRequired')
      f((b.eligibility ?? null) === (r.eligibility_requirements ?? null), 'eligibility')
      f(
        JSON.stringify(b.requiredDocuments ?? []) === JSON.stringify(r.required_documents ?? []),
        'requiredDocuments'
      )
      f(
        (b.fees ?? null) === (r.fees ?? null) &&
          (b.recordRestrictions ?? null) === (r.record_restrictions ?? null),
        'fees/recordRestrictions'
      )
      f(b.builtForPeopleWithRecords === (r.reentry_focused === true), 'builtForPeopleWithRecords')
      f(JSON.stringify(b.languages ?? []) === JSON.stringify(r.languages ?? []), 'languages')
      f(
        (b.lastReviewed ?? null) === (r.ai_last_verified ? null : lastReviewed(r)) ||
          b.lastReviewed === lastReviewed(r),
        `lastReviewed ${b.lastReviewed} vs ${lastReviewed(r)}`
      )
      f(typeof b.caveat === 'string' && b.caveat.length > 20 && /contact/i.test(b.caveat), 'caveat')
      f(typeof b.source === 'string' && b.source.length > 0, 'source')
      f(
        JSON.stringify(b).length < 20_000,
        `size ${JSON.stringify(b).length} bytes (target under 20 KB)`
      )
      j.check(`${url} (${r.address_type}): JSON matches the record`, fails.length === 0, {
        expected: 'every field as recorded',
        actual: fails.slice(0, 8),
        url,
        pendingSpec: false,
      })
    }
    // Markdown for two listings (rate limit: keep it small).
    for (const r of goldenList().slice(0, 2)) {
      const url = `/data/listings/${r.id}.md`
      const res = await dataGet(request, url, H())
      if (res.status() !== 200) {
        j.check(`${url}: HTTP 200 Markdown`, false, {
          expected: 200,
          actual: res.status(),
          url,
          pendingSpec: res.status() === 404,
        })
        continue
      }
      const md = await res.text()
      const fails: string[] = []
      if (!/markdown/.test(res.headers()['content-type'] || '')) fails.push('content-type')
      if (!md.startsWith(`# ${r.name}`)) fails.push('first heading is not the name')
      if (!md.includes(CANON + listingPath(r))) fails.push('canonical URL')
      if (r.phone && !md.includes(r.phone)) fails.push('phone')
      if (!/hours/i.test(md)) fails.push('hours')
      j.check(
        `${url}: Markdown has the name heading, canonical URL, phone and hours`,
        fails.length === 0,
        { expected: 'all', actual: fails, url }
      )
    }
    // Unknown and inactive ids.
    const inactive = query<{ id: string }>(
      `select id from resources where status <> 'active' limit 1`
    )[0]?.id
    for (const [what, id] of [
      ['unknown', '00000000-0000-4000-8000-000000000000'],
      ['inactive', inactive],
    ] as const) {
      if (!id) continue
      const res = await dataGet(request, `/data/listings/${id}.json`, H())
      j.check(`/data/listings/{${what} id}.json returns 404`, res.status() === 404, {
        expected: 404,
        actual: res.status(),
        url: `/data/listings/${id}.json`,
        pendingSpec: true,
      })
    }
  }
)

test(
  'J15 /data/resources.json agrees with the results page',
  TAG,
  async ({ request, journey: j }) => {
    const q = 'lat=38.06517305670829&lng=-122.1601538539035&distance=25&categories=food'
    const url = `/data/resources.json?${q}`
    const res = await dataGet(request, url, H())
    if (res.status() !== 200) {
      j.check('/data/resources.json is HTTP 200 JSON', false, {
        expected: 200,
        actual: res.status(),
        url,
        pendingSpec: res.status() === 404,
      })
      return
    }
    const b = (await res.json()) as Record<string, any>
    const pageHtml = htmlText(
      await (
        await request.get(`/resources?${q}&locationName=Benicia%2C+CA`, { headers: H() })
      ).text()
    )
    const shown = Number(pageHtml.match(/([\d,]+) resources?/)?.[1]?.replace(/,/g, ''))
    j.check(
      'total equals the count the /resources page shows for the same query',
      b.total === shown,
      { expected: shown, actual: b.total, url }
    )
    const shape = ['query', 'total', 'page', 'pageSize', 'results', 'next'].filter((k) => !(k in b))
    j.check('response has query, total, page, pageSize, results, next', shape.length === 0, {
      expected: 'all keys',
      actual: `missing ${shape}`,
      url,
    })
    const item = b.results?.[0]
    j.check(
      'each result has id, name, canonical url, primaryCategory, phone and location',
      Boolean(
        item?.id &&
        item?.name &&
        /^https:\/\/reentrymap\.org\//.test(item?.url || '') &&
        item?.primaryCategory &&
        'phone' in item &&
        item?.location?.type
      ),
      { expected: 'id, name, url, primaryCategory, phone, location{type,...}', actual: item, url }
    )
    j.check(
      'results are 20 per page with a next link when there are more',
      b.pageSize === 20 &&
        b.results.length === Math.min(20, b.total) &&
        b.total > 20 === Boolean(b.next),
      {
        expected: 'pageSize 20, next when total > 20',
        actual: { pageSize: b.pageSize, n: b.results?.length, next: b.next },
        url,
      }
    )
    if (b.next) {
      const nextPath = new URL(b.next, CANON).pathname + new URL(b.next, CANON).search
      const r2 = await dataGet(request, nextPath, H())
      const b2 = r2.status() === 200 ? await r2.json() : null
      j.check(
        'the next link returns page 2 with different results',
        b2?.page === 2 && b2.results?.[0]?.id !== b.results[0].id,
        { expected: 'page 2', actual: b2 ? b2.page : r2.status(), url: nextPath }
      )
    }
  }
)

/* ---------------- stable addresses ---------------- */

test(
  'J15 /r/{id} and old slugs redirect to the canonical listing',
  TAG,
  async ({ request, journey: j }) => {
    const r = golden().physicalHours!
    const res = await request.get(`/r/${r.id}`, { headers: H(), maxRedirects: 0 })
    j.check(
      '/r/{id} redirects to the canonical URL',
      [301, 302, 307, 308].includes(res.status()) &&
        new URL(res.headers()['location'] || '', CANON).pathname === listingPath(r),
      {
        expected: listingPath(r),
        actual: `${res.status()} ${res.headers()['location']}`,
        url: `/r/${r.id}`,
      }
    )

    // Old addresses: a reviewed rename alias, and an inactive duplicate's slug.
    const olds: { why: string; path: string; to: string }[] = []
    for (const a of query<{
      state: string
      city: string
      alias: string
      id: string
      name: string
      slug: string | null
    }>(
      `select state, city, id, name, slug, provenance->'public_slug_aliases'->>0 as alias from resources where status = 'active' and provenance ? 'public_slug_aliases' and city is not null limit 2`
    )) {
      olds.push({
        why: 'renamed listing alias',
        path: `/${a.state.toLowerCase()}/${a.city.toLowerCase().replace(/\s+/g, '-')}/${a.alias}`,
        to: listingPath(a),
      })
    }
    for (const d of query<{ state: string; city: string; name: string }>(
      `select state, city, name from resources where status = 'inactive' and city is not null and state is not null order by md5(id::text) limit 4`
    )) {
      const slug = d.name
        .toLowerCase()
        .replace(/[^a-z0-9\s-]/g, '')
        .replace(/\s+/g, '-')
        .replace(/-+/g, '-')
        .trim()
        .slice(0, 100)
      olds.push({
        why: 'inactive duplicate',
        path: `/${d.state.toLowerCase()}/${d.city.toLowerCase().replace(/\s+/g, '-')}/${slug}`,
        to: '',
      })
    }
    let tested = 0
    for (const o of olds) {
      const r1 = await request.get(o.path, { headers: H(), maxRedirects: 0 })
      if (![301, 302, 307, 308].includes(r1.status())) {
        if (o.why === 'renamed listing alias')
          j.check(`old slug (${o.why}) redirects`, false, {
            expected: 'a redirect',
            actual: r1.status(),
            url: o.path,
          })
        continue
      }
      tested++
      const loc = new URL(r1.headers()['location'] || '', CANON).pathname
      j.check(
        `old slug (${o.why}) redirects permanently (301/308)`,
        [301, 308].includes(r1.status()),
        { expected: '301 or 308', actual: `${r1.status()} -> ${loc}`, url: o.path }
      )
      const dest = await request.get(loc, { headers: H(), maxRedirects: 0 })
      j.check(
        `old slug (${o.why}) lands on a live canonical page`,
        dest.status() === 200 && (!o.to || loc === o.to),
        { expected: o.to || '200 page', actual: `${dest.status()} ${loc}`, url: o.path }
      )
    }
    j.check('at least one old address was available to test', tested > 0, {
      expected: '>= 1',
      actual: tested,
      url: '/',
    })
  }
)

/* ---------------- access ---------------- */

for (const a of AGENTS) {
  test(
    `J15 ${a.name}: ten sequential requests get no 403, 429 or CAPTCHA`,
    TAG,
    async ({ request, journey: j }) => {
      const paths = [
        '/',
        '/ca',
        '/ca/oakland',
        '/ca/oakland/category/food',
        '/robots.txt',
        '/sitemap.xml',
        '/llms.txt',
        listingPath(golden().physicalHours!),
        listingPath(golden().hotline!),
        '/about',
      ]
      const bad: string[] = []
      let bytes = 0
      for (const p of paths) {
        const res = await request.get(p, { headers: H(a) })
        const body = await res.text()
        bytes += body.length
        if (
          [403, 429].includes(res.status()) ||
          /captcha|cf-chl|challenge-platform|are you a robot/i.test(body.slice(0, 20_000))
        )
          bad.push(`${p}: ${res.status()}`)
        if (res.status() >= 500) bad.push(`${p}: ${res.status()}`)
      }
      j.check(
        `${a.name}: 10 sequential requests succeed without 403/429/CAPTCHA`,
        bad.length === 0,
        { expected: 'no 403/429/5xx', actual: bad, url: '/' }
      )
      void bytes
    }
  )
}

test(
  'J15 size: what an agent has to read for one listing',
  TAG,
  async ({ request, journey: j }) => {
    const r = golden().physicalHours!
    const res = await request.get(listingPath(r), { headers: H() })
    const html = await res.text()
    const lean = await dataGet(request, `/data/listings/${r.id}.json`, H())
    const leanSize = lean.status() === 200 ? (await lean.body()).length : null
    j.check(
      'a lean machine-readable version of a listing is under 20 KB',
      leanSize !== null && leanSize < 20_480,
      {
        expected: '< 20480 bytes',
        actual: leanSize ?? `status ${lean.status()}`,
        url: `/data/listings/${r.id}.json`,
        pendingSpec: lean.status() === 404,
      }
    )
    // Informational: the HTML page weight (about 173 KB at design time).
    j.records.push({
      journey: j.journeyId,
      test: j.info.title,
      project: j.project,
      check: 'listing page HTML size (informational)',
      status: 'pass',
      actual: `${Math.round(html.length / 1024)} KB of HTML`,
      url: listingPath(r),
    })
  }
)

// Anonymous usage counts (F039): the tap endpoint takes only agreed names. This suite runs from our
// own server, which is never counted, so these requests add nothing to the counts.
test(
  'J15 usage tap endpoint accepts only agreed tap names',
  TAG,
  async ({ request, journey: j }) => {
    const ok = await request.post('/api/usage', { data: { name: 'call' } })
    j.check('an agreed tap ("call") answers 204', ok.status() === 204, {
      expected: 204,
      actual: ok.status(),
      url: '/api/usage',
    })
    const bad = await request.post('/api/usage', { data: { name: 'typed words' } })
    j.check('any other name is refused with 400', bad.status() === 400, {
      expected: 400,
      actual: bad.status(),
      url: '/api/usage',
    })
  }
)

// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  routeOf,
  standIn,
  shouldCount,
  referrerOf,
  searchEvent,
  buildSend,
  isPageRequest,
  TAPS,
} from '@/lib/server/usage-counts'

// Usage counts for reentrymap.org through our own Umami (F039, reentry_app F192): which kind of
// page opened and a few named taps, never who, never typed words, never the real address.
const config = {
  url: 'http://127.0.0.1:3271/stats/api/send',
  websiteId: 'site-1',
  key: 'test-key',
  skip: ['127.0.0.1', '181.214.133.151'],
}
const headers = (h: Record<string, string> = {}) => new Headers(h)

describe('routeOf', () => {
  it('turns addresses into route patterns, keeping only the state and public category', () => {
    expect(routeOf('/')).toBe('/')
    expect(routeOf('/resources')).toBe('/resources')
    expect(routeOf('/ca')).toBe('/ca')
    expect(routeOf('/ca/benicia')).toBe('/ca/[city]')
    expect(routeOf('/ca/benicia/benicia-food-pantry')).toBe('/ca/[city]/[listing]')
    expect(routeOf('/ca/benicia/category/food')).toBe('/ca/[city]/category/food')
    expect(routeOf('/category/housing')).toBe('/category/housing')
    expect(routeOf('/r/11111111-2222-3333-4444-555555555555')).toBe('/r/[id]')
    expect(routeOf('/favorites')).toBe('/favorites')
  })
  it('never sends staff pages, API calls, files or unknown shapes', () => {
    expect(routeOf('/admin/resources')).toBeNull()
    expect(routeOf('/api/usage')).toBeNull()
    expect(routeOf('/data/listings/x.json')).toBeNull()
    expect(routeOf('/_next/static/a.js')).toBeNull()
    expect(routeOf('/sitemap.xml')).toBeNull()
    expect(routeOf('/ca/benicia/category/not-a-category')).toBe('/ca/[city]/category/[category]')
  })
})

describe('standIn', () => {
  it('is a 127/8 address that changes with the day, so a phone cannot be linked across days', async () => {
    const a = await standIn('203.0.113.9', 'k', new Date('2026-12-09T12:00:00Z'))
    const b = await standIn('203.0.113.9', 'k', new Date('2026-12-09T23:00:00Z'))
    const c = await standIn('203.0.113.9', 'k', new Date('2026-12-10T01:00:00Z'))
    expect(a).toMatch(/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/)
    expect(a).toBe(b)
    expect(c).not.toBe(a)
    expect(a).not.toContain('203')
  })
})

describe('shouldCount', () => {
  it('counts ordinary visitors only', () => {
    expect(shouldCount(config, '203.0.113.9', headers())).toBe(true)
    expect(shouldCount(config, '203.0.113.9', headers({ dnt: '1' }))).toBe(false)
    expect(shouldCount(config, '203.0.113.9', headers({ 'sec-gpc': '1' }))).toBe(false)
    expect(shouldCount(config, '127.0.0.1', headers())).toBe(false)
    expect(shouldCount(config, '181.214.133.151', headers())).toBe(false)
    expect(shouldCount({ ...config, websiteId: '' }, '203.0.113.9', headers())).toBe(false)
    expect(shouldCount({ ...config, key: '' }, '203.0.113.9', headers())).toBe(false)
  })
})

describe('referrerOf', () => {
  it('keeps only another site, and only its name', () => {
    expect(referrerOf('https://www.google.com/search?q=reentry+housing', 'reentrymap.org')).toBe(
      'https://www.google.com'
    )
    expect(referrerOf('https://reentrymap.org/ca', 'reentrymap.org')).toBe('')
    expect(referrerOf('', 'reentrymap.org')).toBe('')
    expect(referrerOf('android-app://x', 'reentrymap.org')).toBe('')
  })
})

describe('searchEvent', () => {
  it('counts a search by category and kind of place, never the words or the place', () => {
    const e = searchEvent(
      new URLSearchParams(
        'categories=food&lat=38.1&lng=-122.2&distance=25&locationName=Benicia%2C+CA&search=bed+tonight'
      )
    )
    expect(e).toEqual({ name: 'search', data: { category: 'food', place: 'nearby' } })
    expect(JSON.stringify(e)).not.toMatch(/Benicia|bed|38\.1/)
    expect(searchEvent(new URLSearchParams('categories=food,housing&state=CA'))?.data).toEqual({
      category: 'multiple',
      place: 'state',
    })
    expect(searchEvent(new URLSearchParams('search=shelter&city=Oakland&state=CA'))?.data).toEqual({
      category: 'none',
      place: 'city',
    })
    expect(searchEvent(new URLSearchParams('north=1&south=0&east=1&west=0'))?.data.place).toBe(
      'map area'
    )
  })
})

describe('isPageRequest', () => {
  it('counts full page loads and client navigations, not prefetches or assets', () => {
    expect(isPageRequest('GET', headers({ 'sec-fetch-dest': 'document' }))).toBe(true)
    expect(isPageRequest('GET', headers({ rsc: '1' }))).toBe(true)
    expect(isPageRequest('GET', headers({ rsc: '1', 'next-router-prefetch': '1' }))).toBe(false)
    expect(
      isPageRequest('GET', headers({ 'sec-fetch-dest': 'document', purpose: 'prefetch' }))
    ).toBe(false)
    expect(isPageRequest('HEAD', headers({ 'sec-fetch-dest': 'document' }))).toBe(false)
    expect(isPageRequest('GET', headers({ 'sec-fetch-dest': 'image' }))).toBe(false)
  })
})

describe('buildSend', () => {
  it('builds the Umami request with a stand-in address and no query, IDs or words', async () => {
    const req = await buildSend(config, {
      ip: '203.0.113.9',
      userAgent: 'Mozilla/5.0',
      hostname: 'reentrymap.org',
      route: '/ca/[city]',
      referrer: 'https://www.google.com',
      language: 'en-US',
      name: 'call',
    })
    expect(req.url).toBe(config.url)
    expect(req.headers['X-Forwarded-For']).toMatch(/^127\./)
    expect(req.headers['User-Agent']).toBe('Mozilla/5.0')
    expect(JSON.parse(req.body)).toEqual({
      type: 'event',
      payload: {
        website: 'site-1',
        hostname: 'reentrymap.org',
        url: '/ca/[city]',
        referrer: 'https://www.google.com',
        language: 'en-US',
        screen: '',
        name: 'call',
      },
    })
    expect(req.body).not.toContain('203.0.113.9')
  })
  it('allows only the agreed taps', () => {
    expect(TAPS).toEqual([
      'call',
      'directions',
      'website',
      'map',
      'save',
      'report-problem',
      'filters',
    ])
  })
})

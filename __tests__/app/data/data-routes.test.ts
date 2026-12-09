// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const listing = {
  id: '11111111-2222-3333-4444-555555555555',
  name: 'Benicia Food Pantry',
  slug: 'benicia-food-pantry',
  status: 'active',
  primary_category: 'food',
  categories: ['food'],
  address: '150 East K Street',
  address_type: 'physical',
  city: 'Benicia',
  state: 'CA',
  zip: '94510',
  latitude: 38.05,
  longitude: -122.15,
  phone: '(707) 555-0100',
  hours: null,
}
const mocks = vi.hoisted(() => ({
  byId: vi.fn(),
  list: vi.fn(),
  count: vi.fn(),
}))
vi.mock('@/lib/api/resources', () => ({
  getResourceById: mocks.byId,
  getResources: mocks.list,
  getResourcesCount: mocks.count,
}))
const places = vi.hoisted(() => ({ suggest: vi.fn() }))
vi.mock('@/lib/server/place-search', () => ({ suggestPlaces: places.suggest }))

import { GET as listingGET } from '@/app/data/listings/[file]/route'
import { GET as searchGET } from '@/app/data/resources.json/route'
import { GET as llmsGET } from '@/app/llms.txt/route'

const params = (file: string) => ({ params: Promise.resolve({ file }) })

describe('agent data endpoints (I059)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.byId.mockResolvedValue({ data: listing, error: null })
    mocks.list.mockResolvedValue({ data: [listing], error: null })
    mocks.count.mockResolvedValue({ data: 41, error: null })
  })

  it('serves a listing as JSON', async () => {
    const res = await listingGET(
      new NextRequest('https://reentrymap.org/data/listings/x.json'),
      params(`${listing.id}.json`)
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('application/json')
    const body = await res.json()
    expect(body.url).toBe('https://reentrymap.org/ca/benicia/benicia-food-pantry')
    expect(body.location.point).toEqual({ latitude: 38.05, longitude: -122.15 })
  })

  it('serves a listing as Markdown', async () => {
    const res = await listingGET(
      new NextRequest('https://reentrymap.org/data/listings/x.md'),
      params(`${listing.id}.md`)
    )
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toContain('text/markdown')
    expect((await res.text()).startsWith('# Benicia Food Pantry')).toBe(true)
  })

  it('returns 404 for inactive, unknown or malformed listings', async () => {
    mocks.byId.mockResolvedValueOnce({ data: { ...listing, status: 'inactive' }, error: null })
    expect(
      (await listingGET(new NextRequest('https://reentrymap.org/'), params(`${listing.id}.json`)))
        .status
    ).toBe(404)
    mocks.byId.mockResolvedValueOnce({ data: null, error: new Error('Resource not found') })
    expect(
      (await listingGET(new NextRequest('https://reentrymap.org/'), params(`${listing.id}.json`)))
        .status
    ).toBe(404)
    expect(
      (await listingGET(new NextRequest('https://reentrymap.org/'), params('not-a-uuid.json')))
        .status
    ).toBe(404)
    expect(
      (await listingGET(new NextRequest('https://reentrymap.org/'), params(`${listing.id}.html`)))
        .status
    ).toBe(404)
    expect(mocks.byId).toHaveBeenCalledTimes(2)
  })

  it('serves search results with the same scope as the results page', async () => {
    const res = await searchGET(
      new NextRequest(
        'https://reentrymap.org/data/resources.json?lat=38.06&lng=-122.16&distance=25&categories=food'
      )
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body).toMatchObject({ total: 41, page: 1, pageSize: 20 })
    expect(body.results[0]).toMatchObject({
      name: 'Benicia Food Pantry',
      url: 'https://reentrymap.org/ca/benicia/benicia-food-pantry',
      phone: '(707) 555-0100',
      location: { type: 'physical', address: '150 East K Street' },
    })
    expect(body.next).toContain('page=2')
    expect(mocks.count).toHaveBeenCalledWith(
      expect.objectContaining({
        latitude: 38.06,
        longitude: -122.16,
        radius_miles: 25,
        categories: ['food'],
      })
    )
  })

  it('searches near a place name, so agents need not guess coordinates', async () => {
    places.suggest.mockResolvedValue([
      {
        id: 'place:0605290',
        label: 'Benicia, CA',
        kind: 'place',
        state: 'CA',
        latitude: 38.07,
        longitude: -122.16,
      },
    ])
    const res = await searchGET(
      new NextRequest(
        'https://reentrymap.org/data/resources.json?near=Benicia%2C%20CA&categories=id-documents'
      )
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.place).toMatchObject({
      label: 'Benicia, CA',
      latitude: 38.07,
      longitude: -122.16,
      distance: 25,
    })
    expect(mocks.count).toHaveBeenCalledWith(
      expect.objectContaining({
        latitude: 38.07,
        longitude: -122.16,
        radius_miles: 25,
        categories: ['id-documents'],
      })
    )
    expect(body.next === null || body.next.includes('lat=38.07')).toBe(true)
  })

  it('says how to fix a place name it cannot find', async () => {
    places.suggest.mockResolvedValue([])
    const res = await searchGET(
      new NextRequest('https://reentrymap.org/data/resources.json?near=Nowhereville')
    )
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/City, ST|ZIP/)
  })

  it('includes hours and the review date in search results', async () => {
    mocks.list.mockResolvedValue({
      data: [
        {
          ...listing,
          hours: { monday: '9:00 AM - 5:00 PM' },
          last_verified_at: '2026-12-05T20:00:00Z',
          timezone: 'America/Los_Angeles',
        },
      ],
      error: null,
    })
    const res = await searchGET(
      new NextRequest('https://reentrymap.org/data/resources.json?state=CA')
    )
    const [first] = (await res.json()).results
    expect(first.hours).toEqual({
      byDay: { monday: '9:00 AM - 5:00 PM' },
      text: null,
      confirmed: true,
    })
    expect(first.lastReviewed).toBe('2026-12-05')
  })

  it('publishes llms.txt pointing agents at the sitemap and data endpoints', async () => {
    const res = await llmsGET()
    expect(res.headers.get('content-type')).toContain('text/plain')
    const body = await res.text()
    for (const part of [
      'https://reentrymap.org/sitemap.xml',
      '/data/listings/',
      '/data/resources.json',
    ]) {
      expect(body).toContain(part)
    }
  })
})

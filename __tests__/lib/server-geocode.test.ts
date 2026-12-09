// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ suggestPlaces: vi.fn() }))
vi.mock('@/lib/server/place-search', () => ({ suggestPlaces: mocks.suggestPlaces }))

import { geocodeAddressServer } from '@/lib/server/geocode'

const censusMatch = {
  result: {
    addressMatches: [
      {
        matchedAddress: '108 COLLEGE ST, SOMERSET, KY, 42501',
        coordinates: { x: -84.6017, y: 37.094 },
        addressComponents: { city: 'SOMERSET', state: 'KY', zip: '42501' },
        geographies: { Counties: [{ NAME: 'Pulaski County' }] },
      },
    ],
  },
}

describe('server geocoding provider', () => {
  beforeEach(() => mocks.suggestPlaces.mockReset())
  afterEach(() => vi.unstubAllGlobals())

  it('uses the free Census Geocoder for street addresses by default', async () => {
    const fetcher = vi.fn(async () => Response.json(censusMatch))
    vi.stubGlobal('fetch', fetcher)
    const result = await geocodeAddressServer('108 College Street, Somerset, KY 42501', 'census')
    expect(result).toMatchObject({
      latitude: 37.094,
      longitude: -84.6017,
      formattedAddress: '108 COLLEGE ST, SOMERSET, KY, 42501',
      county: 'Pulaski',
      state: 'KY',
      zip: '42501',
      source: 'census',
    })
    const url = String((fetcher.mock.calls[0] as unknown[])[0])
    expect(url).toMatch(
      /^https:\/\/geocoding\.geo\.census\.gov\/geocoder\/geographies\/onelineaddress\?/
    )
    expect(url).not.toContain('googleapis')
  })

  it('falls back to our Census place list for a town without a street', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json({ result: { addressMatches: [] } }))
    )
    mocks.suggestPlaces.mockResolvedValue([
      {
        id: 'place:2171688',
        label: 'Somerset, KY',
        kind: 'place',
        state: 'KY',
        latitude: 37.09,
        longitude: -84.6,
      },
    ])
    expect(await geocodeAddressServer('Somerset, KY', 'census')).toMatchObject({
      latitude: 37.09,
      longitude: -84.6,
      formattedAddress: 'Somerset, KY',
      state: 'KY',
      source: 'census-place',
    })
  })

  it('returns null rather than calling Google when Census finds nothing', async () => {
    const fetcher = vi.fn(async () => Response.json({ result: { addressMatches: [] } }))
    vi.stubGlobal('fetch', fetcher)
    mocks.suggestPlaces.mockResolvedValue([])
    expect(await geocodeAddressServer('nowhere at all', 'census')).toBeNull()
    expect(fetcher.mock.calls.every(([url]) => !String(url).includes('googleapis'))).toBe(true)
  })
})

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const g = vi.hoisted(() => ({
  init: vi.fn(),
  predictions: [] as unknown[],
  geocode: vi.fn(),
  loc: { lat: () => 37.09, lng: () => -84.6 } as { lat: () => number; lng: () => number } | null,
}))
vi.mock('@/lib/google-maps', () => ({ initializeGoogleMaps: g.init }))

import { censusPlaceSearch, getPlaceSearchClient, googlePlaceSearch } from '@/lib/places/client'

const place = { id: 'place:2171688', label: 'Somerset, KY', latitude: 37.09, longitude: -84.6 }

describe('censusPlaceSearch', () => {
  beforeEach(() => vi.stubGlobal('fetch', vi.fn()))
  afterEach(() => vi.unstubAllGlobals())
  const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body })

  it('suggest calls the API and maps to id/description with split label parts', async () => {
    vi.mocked(fetch).mockResolvedValue(ok({ places: [place] }) as Response)
    const out = await censusPlaceSearch.suggest('somer & co')
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe('/api/places/suggest?q=somer%20%26%20co')
    expect(out).toEqual([
      {
        id: 'place:2171688',
        description: 'Somerset, KY',
        mainText: 'Somerset',
        secondaryText: 'KY',
      },
    ])
  })
  it('suggest returns [] for short input without fetching, and on failure', async () => {
    expect(await censusPlaceSearch.suggest('a')).toEqual([])
    expect(fetch).not.toHaveBeenCalled()
    vi.mocked(fetch).mockResolvedValue({ ok: false, status: 500 } as Response)
    expect(await censusPlaceSearch.suggest('somer')).toEqual([])
  })
  it('resolve returns coordinates and the display name, or null', async () => {
    vi.mocked(fetch).mockResolvedValue(ok({ place }) as Response)
    expect(await censusPlaceSearch.resolve('place:2171688')).toEqual({
      latitude: 37.09,
      longitude: -84.6,
      displayName: 'Somerset, KY',
    })
    vi.mocked(fetch).mockResolvedValue({ ok: false, status: 404 } as Response)
    expect(await censusPlaceSearch.resolve('place:1')).toBeNull()
  })
  it('reverse returns the label, or null', async () => {
    vi.mocked(fetch).mockResolvedValue(ok({ place }) as Response)
    expect(await censusPlaceSearch.reverse(37.09, -84.6)).toBe('Somerset, KY')
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe('/api/places/reverse?lat=37.09&lng=-84.6')
    vi.mocked(fetch).mockResolvedValue(ok({ place: null }) as Response)
    expect(await censusPlaceSearch.reverse(0, 0)).toBeNull()
  })
  it('never loads Google', async () => {
    vi.mocked(fetch).mockResolvedValue(ok({ places: [] }) as Response)
    await censusPlaceSearch.suggest('somer')
    expect(g.init).not.toHaveBeenCalled()
  })
})

describe('googlePlaceSearch', () => {
  beforeEach(() => {
    g.init.mockReset()
    g.geocode.mockReset()
    g.loc = { lat: () => 37.09, lng: () => -84.6 }
    g.init.mockResolvedValue({
      places: {
        AutocompleteService: class {
          async getPlacePredictions(req: unknown) {
            g.predictions.push(req)
            return {
              predictions: [
                {
                  place_id: 'abc',
                  description: 'Dallas, TX, USA',
                  structured_formatting: { main_text: 'Dallas', secondary_text: 'TX, USA' },
                },
              ],
            }
          }
        },
        Place: class {
          get location() {
            return g.loc
          }
          async fetchFields() {}
        },
      },
      geocoding: {
        Geocoder: class {
          geocode = g.geocode
        },
      },
    })
  })

  it('suggest uses US-restricted region predictions as before', async () => {
    g.predictions.length = 0
    const out = await googlePlaceSearch.suggest('dal')
    expect(g.predictions[0]).toEqual({
      input: 'dal',
      componentRestrictions: { country: 'us' },
      types: ['(regions)'],
    })
    expect(out).toEqual([
      { id: 'abc', description: 'Dallas, TX, USA', mainText: 'Dallas', secondaryText: 'TX, USA' },
    ])
  })
  it('resolve returns coordinates with the supplied description as display name', async () => {
    expect(await googlePlaceSearch.resolve('abc', 'Dallas, TX')).toEqual({
      latitude: 37.09,
      longitude: -84.6,
      displayName: 'Dallas, TX',
    })
    g.loc = null
    expect(await googlePlaceSearch.resolve('abc', 'Dallas, TX')).toBeNull()
  })
  it('reverse formats "City, ST" from the locality, else the formatted address', async () => {
    g.geocode.mockResolvedValueOnce({
      results: [
        {
          types: ['locality'],
          formatted_address: 'Oakland, CA, USA',
          address_components: [
            { types: ['locality'], long_name: 'Oakland', short_name: 'Oakland' },
            { types: ['administrative_area_level_1'], long_name: 'California', short_name: 'CA' },
          ],
        },
      ],
    })
    expect(await googlePlaceSearch.reverse(37.8, -122.2)).toBe('Oakland, CA')
    g.geocode.mockResolvedValueOnce({
      results: [{ types: ['route'], formatted_address: 'Hwy 27', address_components: [] }],
    })
    expect(await googlePlaceSearch.reverse(1, 1)).toBe('Hwy 27')
    g.geocode.mockResolvedValueOnce({ results: [] })
    expect(await googlePlaceSearch.reverse(1, 1)).toBeNull()
  })
  it('preload loads Google; the census client has no preload', async () => {
    await googlePlaceSearch.preload?.()
    expect(g.init).toHaveBeenCalledTimes(1)
    expect(censusPlaceSearch.preload).toBeUndefined()
  })
})

describe('getPlaceSearchClient', () => {
  it('returns the adapter for a provider name', () => {
    expect(getPlaceSearchClient('census')).toBe(censusPlaceSearch)
    expect(getPlaceSearchClient('google')).toBe(googlePlaceSearch)
  })

  it('shows a ZIP with its town underneath', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          places: [
            {
              id: 'zip:42501',
              label: '42501 (Pulaski County, KY)',
              kind: 'zip',
              state: 'KY',
              latitude: 37.06,
              longitude: -84.63,
            },
          ],
        })
      )
    )
    const [option] = await censusPlaceSearch.suggest('4250')
    expect(option).toMatchObject({ mainText: '42501', secondaryText: 'Pulaski County, KY' })
    vi.unstubAllGlobals()
  })
})

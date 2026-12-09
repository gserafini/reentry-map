import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'

import {
  GoogleSingleResourceMap as SingleResourceMap,
  fitBoundsView,
} from '@/components/map/google/GoogleSingleResourceMap'
import type { Resource } from '@/lib/types/database'
import { initializeGoogleMaps } from '@/lib/google-maps'

vi.mock('@/lib/google-maps', () => ({
  initializeGoogleMaps: vi.fn().mockResolvedValue({
    places: {},
    geocoding: {},
    maps: {},
    marker: {},
  }),
}))

vi.mock('@/lib/utils/map-marker-icon', () => ({
  createCategoryMarkerElement: vi.fn(() => document.createElement('div')),
}))

describe('SingleResourceMap', () => {
  const baseResource = {
    id: 'resource-1',
    name: 'Blessed Abode Homes',
    address: '',
    latitude: null,
    longitude: null,
    primary_category: 'housing',
    status: 'active',
    description: 'Regional housing resource',
    phone: null,
    email: null,
    website: null,
    services_offered: null,
    rating_average: null,
    rating_count: null,
    verified: false,
    accepts_records: true,
    appointment_required: false,
    created_at: '2026-06-11T00:00:00Z',
    updated_at: '2026-06-11T00:00:00Z',
    categories: ['housing'],
    tags: null,
    eligibility_requirements: null,
    hours: null,
    photos: null,
    logo_url: null,
    timezone: 'America/Los_Angeles',
    zip: null,
    slug: 'blessed-abode-homes',
    state: 'TX',
    city: 'Lubbock',
    county: null,
    view_count: 0,
    review_count: 0,
    ai_discovered: false,
    ai_enriched: false,
    ai_last_verified: null,
    ai_verification_score: null,
    data_completeness_score: null,
    phone_verified: false,
    phone_last_verified: null,
    verified_by: null,
    verified_date: null,
    status_reason: null,
  } as unknown as Resource

  const countyGeojson = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { name: 'Pulaski County, KY' },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [-84.9, 36.9],
              [-84.2, 36.9],
              [-84.2, 37.3],
              [-84.9, 36.9],
            ],
          ],
        },
      },
    ],
  }

  function mockServiceArea(payload: unknown, ok = true) {
    global.fetch = vi.fn().mockResolvedValue({
      ok,
      status: ok ? 200 : 404,
      json: async () => payload,
    }) as unknown as typeof fetch
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockServiceArea({
      kind: 'none',
      label: '',
      areas: [],
      unresolved: [],
      bbox: null,
      geojson: null,
    })

    global.google = {
      maps: {
        Map: vi.fn(function MapMock(_el, options) {
          return {
            options,
            data: { addGeoJson: vi.fn(), setStyle: vi.fn() },
            fitBounds: vi.fn(),
          }
        }),
        InfoWindow: vi.fn(function InfoWindowMock() {
          return {
            setContent: vi.fn(),
            open: vi.fn(),
            setPosition: vi.fn(),
          }
        }),
        Circle: vi.fn(function CircleMock() {
          return {
            setMap: vi.fn(),
            addListener: vi.fn(),
          }
        }),
        marker: {
          AdvancedMarkerElement: vi.fn(function AdvancedMarkerElementMock() {
            return {
              map: null,
              addListener: vi.fn(),
            }
          }),
        },
      },
    } as unknown as typeof google
  })

  it('shows an informational fallback instead of loading Google Maps when coordinates are missing', async () => {
    render(<SingleResourceMap resource={baseResource} />)

    expect(
      await screen.findByText(/precise map pin isn't available for this resource/i)
    ).toBeInTheDocument()
    expect(vi.mocked(initializeGoogleMaps)).not.toHaveBeenCalled()
  })

  it('uses an approximate city-level map treatment for non-physical resources with approximate coordinates', async () => {
    mockServiceArea({
      kind: 'city',
      label: '',
      areas: [],
      unresolved: ['Lubbock'],
      bbox: null,
      geojson: null,
    })
    render(
      <SingleResourceMap
        resource={
          {
            ...baseResource,
            latitude: 33.5855677,
            longitude: -101.8470215,
            address_type: 'regional',
            service_area: { type: 'city', values: ['Lubbock'] },
          } as unknown as Resource
        }
      />
    )

    // The circle is drawn by a follow-up effect once loading finishes, a render
    // after the Map constructor runs; wait for that final state, not just the map.
    await waitFor(() => expect(global.google.maps.Circle).toHaveBeenCalled())

    const [, options] = vi.mocked(global.google.maps.Map).mock.calls.at(-1) as [
      HTMLElement,
      { center: { lat: number; lng: number }; zoom: number },
    ]

    expect(options.center).toEqual({
      lat: 33.5855677,
      lng: -101.8470215,
    })
    expect(options.zoom).toBe(10)
    expect(global.google.maps.marker.AdvancedMarkerElement).not.toHaveBeenCalled()
    expect(global.google.maps.Circle).toHaveBeenCalled()
    expect(screen.getByText(/approximate city-level location/i)).toBeInTheDocument()
  })
  it('draws the whole county from its boundary instead of a circle around a guessed point', async () => {
    mockServiceArea({
      kind: 'county',
      label: 'Pulaski County, KY',
      areas: [{ name: 'Pulaski County, KY', kind: 'county', geoid: '21199' }],
      unresolved: [],
      bbox: [-84.9, 36.9, -84.2, 37.3],
      geojson: countyGeojson,
    })
    render(
      <SingleResourceMap
        resource={
          {
            ...baseResource,
            city: 'Somerset',
            state: 'KY',
            address_type: 'regional',
            service_area: { type: 'county', values: ['Pulaski County, KY'] },
          } as unknown as Resource
        }
      />
    )

    await waitFor(() => expect(global.google.maps.Map).toHaveBeenCalled())
    const map = vi.mocked(global.google.maps.Map).mock.results.at(-1)!.value as {
      data: { addGeoJson: ReturnType<typeof vi.fn> }
      fitBounds: ReturnType<typeof vi.fn>
    }
    await waitFor(() => expect(map.data.addGeoJson).toHaveBeenCalledWith(countyGeojson))
    expect(global.fetch).toHaveBeenCalledWith('/api/resources/resource-1/service-area')
    expect(map.fitBounds).toHaveBeenCalledWith(
      { west: -84.9, south: 36.9, east: -84.2, north: 37.3 },
      expect.anything()
    )
    expect(global.google.maps.Circle).not.toHaveBeenCalled()
    expect(global.google.maps.marker.AdvancedMarkerElement).not.toHaveBeenCalled()
    expect(await screen.findByText(/Shaded area: Pulaski County, KY/)).toBeInTheDocument()
    expect(screen.queryByText(/precise map pin/i)).not.toBeInTheDocument()
  })

  it('names any part of the service area it cannot draw', async () => {
    mockServiceArea({
      kind: 'region',
      label: 'Oregon',
      areas: [{ name: 'Oregon', kind: 'state', geoid: '41' }],
      unresolved: ['Southwest Washington'],
      bbox: [-124.6, 41.9, -116.4, 46.3],
      geojson: countyGeojson,
    })
    render(
      <SingleResourceMap
        resource={
          {
            ...baseResource,
            city: 'Portland',
            state: 'OR',
            address_type: 'hotline',
            service_area: { type: 'region', values: ['Oregon', 'Southwest Washington'] },
          } as unknown as Resource
        }
      />
    )

    expect(await screen.findByText(/Shaded area: Oregon/)).toBeInTheDocument()
    expect(screen.getByText(/Also serves Southwest Washington/)).toBeInTheDocument()
  })

  it('does not request boundaries for a physical location', async () => {
    render(
      <SingleResourceMap
        resource={
          {
            ...baseResource,
            address: '108 College Street',
            latitude: 37.09,
            longitude: -84.6,
            address_type: 'physical',
            service_area: { type: 'county', values: ['Pulaski County, KY'] },
          } as unknown as Resource
        }
      />
    )
    await waitFor(() => expect(global.google.maps.marker.AdvancedMarkerElement).toHaveBeenCalled())
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('computes a view that shows the whole service area inside the padded frame', () => {
    const bbox: [number, number, number, number] = [-84.90698, 36.86713, -84.27858, 37.35573]
    const padding = { top: 44, right: 12, bottom: 12, left: 12 }
    const view = fitBoundsView(bbox, 350, 260, padding)
    const scale = 256 * 2 ** view.zoom
    const project = (lng: number, lat: number) => {
      const sin = Math.sin((lat * Math.PI) / 180)
      return {
        x: ((lng + 180) / 360) * scale,
        y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
      }
    }
    const centre = project(view.center.lng, view.center.lat)
    const nw = project(bbox[0], bbox[3])
    const se = project(bbox[2], bbox[1])
    const left = nw.x - (centre.x - 175)
    const top = nw.y - (centre.y - 130)
    const right = se.x - (centre.x - 175)
    const bottom = se.y - (centre.y - 130)
    expect(left).toBeGreaterThanOrEqual(12 - 0.5)
    expect(top).toBeGreaterThanOrEqual(44 - 0.5)
    expect(right).toBeLessThanOrEqual(350 - 12 + 0.5)
    expect(bottom).toBeLessThanOrEqual(260 - 12 + 0.5)
    expect(Math.max((right - left) / (350 - 24), (bottom - top) / (260 - 56))).toBeGreaterThan(0.99)
  })
})

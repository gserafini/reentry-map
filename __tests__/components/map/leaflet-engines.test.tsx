import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { LeafletResourceMap } from '@/components/map/leaflet/LeafletResourceMap'
import { LeafletSingleResourceMap } from '@/components/map/leaflet/LeafletSingleResourceMap'
import type { Resource } from '@/lib/types/database'

vi.mock('@/lib/env', () => ({
  env: { NEXT_PUBLIC_DEFAULT_LATITUDE: 37.8, NEXT_PUBLIC_DEFAULT_LONGITUDE: -122.27 },
}))

const physical = (id: string, lat: number, lng: number) =>
  ({
    id,
    name: `Place ${id}`,
    primary_category: 'food',
    address: '1 Main St',
    latitude: lat,
    longitude: lng,
    slug: id,
    city: 'Somerset',
    state: 'KY',
    address_type: 'physical',
  }) as unknown as Resource

describe('Leaflet map engine (free tiles)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('draws one pin per building and no Google script', async () => {
    const { container } = render(
      <LeafletResourceMap
        resources={[physical('a', 37.09, -84.6), physical('b', 37.1, -84.61)] as never}
        height="400px"
      />
    )
    await waitFor(() => expect(container.querySelectorAll('.leaflet-marker-icon')).toHaveLength(2))
    expect(container.querySelector('[data-map-engine="leaflet"]')).not.toBeNull()
    expect(container.querySelector('img.leaflet-tile, .leaflet-tile-pane')).not.toBeNull()
    expect(document.querySelector('script[src*="maps.googleapis.com"]')).toBeNull()
  })

  it('shades the whole matched service area on a listing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          kind: 'county',
          label: 'Pulaski County, KY',
          areas: [],
          unresolved: [],
          bbox: [-84.9, 36.87, -84.28, 37.36],
          geojson: {
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: {},
                geometry: {
                  type: 'Polygon',
                  coordinates: [
                    [
                      [-84.9, 36.87],
                      [-84.28, 36.87],
                      [-84.28, 37.36],
                      [-84.9, 36.87],
                    ],
                  ],
                },
              },
            ],
          },
        })
      )
    )
    const { container } = render(
      <LeafletSingleResourceMap
        resource={
          {
            ...physical('c', 0, 0),
            latitude: null,
            longitude: null,
            address: '',
            address_type: 'regional',
            service_area: { type: 'county', values: ['Pulaski County, KY'] },
          } as unknown as Resource
        }
        height="300px"
      />
    )
    expect(await screen.findByText(/Shaded area: Pulaski County, KY/)).toBeInTheDocument()
    await waitFor(() =>
      expect(container.querySelector('.leaflet-overlay-pane path')).not.toBeNull()
    )
    expect(container.querySelectorAll('.leaflet-marker-icon')).toHaveLength(0)
  })

  it('pins a building on its listing map', async () => {
    const { container } = render(
      <LeafletSingleResourceMap resource={physical('d', 37.09, -84.6)} height="300px" />
    )
    await waitFor(() => expect(container.querySelectorAll('.leaflet-marker-icon')).toHaveLength(1))
  })
})

describe('local map framing', () => {
  it('leaves statewide and nationwide services off the local map', async () => {
    const national = {
      ...physical('n', 33.58, -101.85),
      address: '',
      address_type: 'hotline',
      service_area: { type: 'nationwide', values: ['United States'] },
    }
    const statewide = {
      ...physical('s', 38.2, -84.87),
      address: '',
      address_type: 'regional',
      service_area: { type: 'statewide', values: ['Kentucky'] },
    }
    const { container } = render(
      <LeafletResourceMap
        resources={[physical('a', 37.09, -84.6), national, statewide] as never}
        height="400px"
      />
    )
    await waitFor(() => expect(container.querySelectorAll('.leaflet-marker-icon')).toHaveLength(1))
    expect(container.querySelectorAll('.leaflet-overlay-pane path')).toHaveLength(0)
  })
})

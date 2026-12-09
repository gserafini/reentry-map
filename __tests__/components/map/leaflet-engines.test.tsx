import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import L from 'leaflet'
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

describe('showing a listed resource on the map (Map button)', () => {
  const near = { latitude: 37.09, longitude: -84.6 }
  const two = [physical('a', 37.09, -84.6), physical('b', 37.3, -84.3)]
  const popupText = (container: HTMLElement) =>
    container.querySelector('.leaflet-popup-content')?.textContent ?? ''

  beforeEach(() => {
    // jsdom has no layout; give the map a real size so panning and clustering behave.
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800)
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(500)
  })
  afterEach(() => vi.restoreAllMocks())

  it('pans to the resource and opens it without reporting a map click', async () => {
    const onResourceClick = vi.fn()
    const setView = vi.spyOn(L.Map.prototype, 'setView')
    const props = { userLocation: near, radiusMiles: 5, onResourceClick, height: '400px' }
    const { container, rerender } = render(
      <LeafletResourceMap resources={two as never} {...props} />
    )
    await waitFor(() => expect(container.querySelectorAll('.leaflet-marker-icon')).toHaveLength(2))
    setView.mockClear()

    rerender(
      <LeafletResourceMap
        resources={two as never}
        {...props}
        selectedResourceId="b"
        focusRequest={{ resourceId: 'b', requestId: 1 }}
      />
    )
    await waitFor(() => expect(popupText(container)).toContain('Place b'))
    // Centered on the pin at the visitor's own zoom.
    expect(setView).toHaveBeenCalledWith([37.3, -84.3], expect.any(Number))
    expect(onResourceClick).not.toHaveBeenCalled()
  })

  it('keeps the pins in place when the selection changes', async () => {
    const { container, rerender } = render(
      <LeafletResourceMap resources={two as never} userLocation={near} radiusMiles={5} />
    )
    await waitFor(() => expect(container.querySelectorAll('.leaflet-marker-icon')).toHaveLength(2))
    const pin = container.querySelector('.leaflet-marker-icon[title="Place a"]')
    rerender(
      <LeafletResourceMap
        resources={two as never}
        userLocation={near}
        radiusMiles={5}
        selectedResourceId="b"
      />
    )
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(pin?.isConnected).toBe(true)
  })

  it('shows the same resource again on a repeat request', async () => {
    const props = { userLocation: near, radiusMiles: 5, selectedResourceId: 'b' }
    const { container, rerender } = render(
      <LeafletResourceMap
        resources={two as never}
        {...props}
        focusRequest={{ resourceId: 'b', requestId: 1 }}
      />
    )
    await waitFor(() => expect(popupText(container)).toContain('Place b'))
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await waitFor(() => expect(popupText(container)).toBe(''))

    rerender(
      <LeafletResourceMap
        resources={two as never}
        {...props}
        focusRequest={{ resourceId: 'b', requestId: 2 }}
      />
    )
    await waitFor(() => expect(popupText(container)).toContain('Place b'))
  })

  it('opens a clustered resource at neighborhood zoom, not street level', async () => {
    // Pins ~40 m apart stay clustered at zoom 15, so the cluster is spread out (spiderfied).
    const many = Array.from({ length: 12 }, (_, i) =>
      physical(`m${i}`, 37.09 + i * 0.0004, -84.6 + i * 0.0004)
    )
    const setView = vi.spyOn(L.Map.prototype, 'setView')
    const { container } = render(
      <LeafletResourceMap
        resources={many as never}
        userLocation={near}
        radiusMiles={100}
        selectedResourceId="m7"
        focusRequest={{ resourceId: 'm7', requestId: 1 }}
      />
    )
    await waitFor(() => expect(popupText(container)).toContain('Place m7'), { timeout: 3000 })
    const zooms = setView.mock.calls.map((call) => call[1]).filter((z) => typeof z === 'number')
    expect(Math.max(...zooms)).toBe(15)
  })
})

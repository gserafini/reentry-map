import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MapProviderProvider } from '@/components/map/MapProviderContext'
import { ResourceMap } from '@/components/map/ResourceMap'
import { SingleResourceMap } from '@/components/map/SingleResourceMap'
import { DEFAULT_MAP_PROVIDER_CONFIG, type MapProviderConfig } from '@/lib/maps/provider-config'
import type { Resource } from '@/lib/types/database'

vi.mock('@/components/map/google/GoogleResourceMap', () => ({
  GoogleResourceMap: () => <div data-testid="google-search-map" />,
}))
vi.mock('@/components/map/leaflet/LeafletResourceMap', () => ({
  LeafletResourceMap: () => <div data-testid="leaflet-search-map" />,
}))
vi.mock('@/components/map/google/GoogleSingleResourceMap', () => ({
  GoogleSingleResourceMap: () => <div data-testid="google-listing-map" />,
}))
vi.mock('@/components/map/leaflet/LeafletSingleResourceMap', () => ({
  LeafletSingleResourceMap: () => <div data-testid="leaflet-listing-map" />,
}))

const withConfig = (config: MapProviderConfig, node: React.ReactNode) => (
  <MapProviderProvider config={config}>{node}</MapProviderProvider>
)
const resource = { id: 'r1', name: 'Help Center' } as Resource

describe('map provider switch', () => {
  it('uses the free Leaflet engine by default', async () => {
    render(
      withConfig(
        DEFAULT_MAP_PROVIDER_CONFIG,
        <>
          <ResourceMap resources={[]} />
          <SingleResourceMap resource={resource} />
        </>
      )
    )
    expect(await screen.findByTestId('leaflet-search-map')).toBeInTheDocument()
    expect(await screen.findByTestId('leaflet-listing-map')).toBeInTheDocument()
    expect(screen.queryByTestId('google-search-map')).not.toBeInTheDocument()
  })

  it('uses Google only when MAP_PROVIDER=google', async () => {
    render(
      withConfig(
        { ...DEFAULT_MAP_PROVIDER_CONFIG, map: 'google' },
        <>
          <ResourceMap resources={[]} />
          <SingleResourceMap resource={resource} />
        </>
      )
    )
    expect(await screen.findByTestId('google-search-map')).toBeInTheDocument()
    expect(await screen.findByTestId('google-listing-map')).toBeInTheDocument()
    expect(screen.queryByTestId('leaflet-search-map')).not.toBeInTheDocument()
  })
})

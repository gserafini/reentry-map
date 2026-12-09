import { describe, expect, it } from 'vitest'
import { DEFAULT_TILES, resolveMapProviderConfig } from '@/lib/maps/provider-config'

describe('map provider switch', () => {
  it('defaults to the free providers', () => {
    expect(resolveMapProviderConfig({})).toEqual({
      map: 'leaflet',
      placeSearch: 'census',
      tiles: DEFAULT_TILES,
    })
  })

  it('switches to Google only when configured', () => {
    const config = resolveMapProviderConfig({
      MAP_PROVIDER: 'Google',
      PLACE_SEARCH_PROVIDER: 'google',
    })
    expect(config.map).toBe('google')
    expect(config.placeSearch).toBe('google')
  })

  it('ignores unknown values and unsafe tile URLs', () => {
    const config = resolveMapProviderConfig({
      MAP_PROVIDER: 'mapquest',
      MAP_TILE_URL: 'http://tiles.example/{z}/{x}/{y}.png',
      MAP_TILE_MAX_ZOOM: '40',
    })
    expect(config.map).toBe('leaflet')
    expect(config.tiles.url).toBe(DEFAULT_TILES.url)
    expect(config.tiles.maxZoom).toBe(DEFAULT_TILES.maxZoom)
  })

  it('accepts another https tile source with its attribution', () => {
    const config = resolveMapProviderConfig({
      MAP_TILE_URL: 'https://tiles.reentrymap.org/{z}/{x}/{y}.png',
      MAP_TILE_ATTRIBUTION: '&copy; OpenStreetMap contributors, Protomaps',
      MAP_TILE_MAX_ZOOM: '15',
    })
    expect(config.tiles).toEqual({
      url: 'https://tiles.reentrymap.org/{z}/{x}/{y}.png',
      attribution: '&copy; OpenStreetMap contributors, Protomaps',
      maxZoom: 15,
    })
  })
})

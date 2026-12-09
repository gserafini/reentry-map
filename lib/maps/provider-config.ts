/**
 * Which map engine and place-search source the site uses. Read on the server at request
 * time, so switching is a config change and a restart, never a code change or rebuild:
 *
 *   MAP_PROVIDER=leaflet|google          (default leaflet: free, no API key)
 *   PLACE_SEARCH_PROVIDER=census|google  (default census: our own Census place list)
 *   MAP_TILE_URL, MAP_TILE_ATTRIBUTION, MAP_TILE_MAX_ZOOM  (Leaflet tiles; default OpenStreetMap)
 *
 * Google bills per map load and per place lookup beyond its free allowance; Reentry Map has
 * no approval for paid API use (Gabriel, 2026-12-09), so Google stays off unless he says so.
 */
export type MapProviderName = 'leaflet' | 'google'
export type PlaceSearchProviderName = 'census' | 'google'

export interface MapTileConfig {
  url: string
  attribution: string
  maxZoom: number
}

export interface MapProviderConfig {
  map: MapProviderName
  placeSearch: PlaceSearchProviderName
  tiles: MapTileConfig
}

export const DEFAULT_TILES: MapTileConfig = {
  url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  attribution:
    '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
  maxZoom: 19,
}

export const DEFAULT_MAP_PROVIDER_CONFIG: MapProviderConfig = {
  map: 'leaflet',
  placeSearch: 'census',
  tiles: DEFAULT_TILES,
}

type EnvSource = Record<string, string | undefined>

/** Pure resolver (tested): unknown values fall back to the free defaults. */
export function resolveMapProviderConfig(source: EnvSource): MapProviderConfig {
  const map = source.MAP_PROVIDER?.trim().toLowerCase() === 'google' ? 'google' : 'leaflet'
  const placeSearch =
    source.PLACE_SEARCH_PROVIDER?.trim().toLowerCase() === 'google' ? 'google' : 'census'
  const url = source.MAP_TILE_URL?.trim()
  const maxZoom = Number(source.MAP_TILE_MAX_ZOOM)
  return {
    map,
    placeSearch,
    tiles: {
      url: url && /^https:\/\/.+\{z\}.+\{x\}.+\{y\}/.test(url) ? url : DEFAULT_TILES.url,
      attribution: source.MAP_TILE_ATTRIBUTION?.trim() || DEFAULT_TILES.attribution,
      maxZoom:
        Number.isInteger(maxZoom) && maxZoom > 0 && maxZoom <= 22 ? maxZoom : DEFAULT_TILES.maxZoom,
    },
  }
}

/** Server only: the current configuration from the process environment. */
export function getMapProviderConfig(): MapProviderConfig {
  return resolveMapProviderConfig(process.env)
}

/** Origin of the tile server, for the Content-Security-Policy img-src list. */
export function getTileOrigin(config: MapProviderConfig = getMapProviderConfig()): string {
  try {
    return new URL(config.tiles.url.replace(/\{[a-z]+\}/gi, '0')).origin
  } catch {
    return new URL(DEFAULT_TILES.url.replace(/\{[a-z]+\}/gi, '0')).origin
  }
}

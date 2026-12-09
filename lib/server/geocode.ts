import { getMapProviderConfig, type PlaceSearchProviderName } from '@/lib/maps/provider-config'
import { suggestPlaces } from '@/lib/server/place-search'

export interface ServerGeocodeResult {
  latitude: number
  longitude: number
  formattedAddress: string
  county?: string
  state?: string
  city?: string
  zip?: string
  source: 'census' | 'census-place' | 'google'
}

const CENSUS_URL = 'https://geocoding.geo.census.gov/geocoder/geographies/onelineaddress'

interface CensusResponse {
  result?: {
    addressMatches?: Array<{
      matchedAddress?: string
      coordinates?: { x?: number; y?: number }
      addressComponents?: { city?: string; state?: string; zip?: string }
      geographies?: { Counties?: Array<{ NAME?: string }> }
    }>
  }
}

function titleCase(text: string | undefined): string | undefined {
  return text ? text.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()) : undefined
}

/** US Census Geocoder: free public street-address matching (no key, no billing). */
async function geocodeWithCensus(address: string): Promise<ServerGeocodeResult | null> {
  const url = new URL(CENSUS_URL)
  url.search = new URLSearchParams({
    address,
    benchmark: 'Public_AR_Current',
    vintage: 'Current_Current',
    layers: 'Counties',
    format: 'json',
  }).toString()
  try {
    const response = await fetch(url.toString(), {
      headers: { 'User-Agent': 'ReentryMap/1.0 (+https://reentrymap.org)' },
      signal: AbortSignal.timeout(8000),
    })
    if (!response.ok) return null
    const body = (await response.json()) as CensusResponse
    const match = body.result?.addressMatches?.[0]
    const x = Number(match?.coordinates?.x)
    const y = Number(match?.coordinates?.y)
    if (!match || !Number.isFinite(x) || !Number.isFinite(y)) return null
    const county = match.geographies?.Counties?.[0]?.NAME?.replace(/\s+County$/i, '')
    return {
      latitude: y,
      longitude: x,
      formattedAddress: match.matchedAddress || address,
      county,
      state: match.addressComponents?.state,
      city: titleCase(match.addressComponents?.city),
      zip: match.addressComponents?.zip,
      source: 'census',
    }
  } catch {
    return null
  }
}

/** A town, county, state or ZIP without a street: our own Census place list. */
async function geocodeWithPlaces(address: string): Promise<ServerGeocodeResult | null> {
  const [place] = await suggestPlaces(address, 1).catch(() => [])
  if (!place) return null
  return {
    latitude: place.latitude,
    longitude: place.longitude,
    formattedAddress: place.label,
    state: place.state || undefined,
    source: 'census-place',
  }
}

interface GoogleGeocodeResponse {
  status: string
  results: Array<{
    formatted_address: string
    geometry: { location: { lat: number; lng: number } }
  }>
}

/** Google Geocoding API: bills beyond the free allowance; only with PLACE_SEARCH_PROVIDER=google. */
async function geocodeWithGoogle(address: string): Promise<ServerGeocodeResult | null> {
  const key = process.env.GOOGLE_MAPS_KEY
  if (!key) return null
  try {
    const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(address)}&key=${key}`
    const data = (await (await fetch(url)).json()) as GoogleGeocodeResponse
    const first = data.status === 'OK' ? data.results[0] : undefined
    if (!first) return null
    return {
      latitude: first.geometry.location.lat,
      longitude: first.geometry.location.lng,
      formattedAddress: first.formatted_address,
      source: 'google',
    }
  } catch {
    return null
  }
}

/**
 * Geocode an address on the server with the configured provider (PLACE_SEARCH_PROVIDER):
 * Census Geocoder, then our Census place list, by default; Google only when configured.
 */
export async function geocodeAddressServer(
  address: string,
  provider: PlaceSearchProviderName = getMapProviderConfig().placeSearch
): Promise<ServerGeocodeResult | null> {
  const query = address.trim()
  if (!query) return null
  if (provider === 'google') return geocodeWithGoogle(query)
  return (await geocodeWithCensus(query)) ?? (await geocodeWithPlaces(query))
}

/** Whether the configured provider can geocode (Census always can; Google needs its key). */
export function serverGeocodingAvailable(): boolean {
  return getMapProviderConfig().placeSearch !== 'google' || Boolean(process.env.GOOGLE_MAPS_KEY)
}

/**
 * Same result shape as Google's Geocoding API, for admin routes written against it, but
 * served by the configured provider (Census by default).
 */
export async function geocodeGoogleShape(address: string): Promise<{
  status: 'OK' | 'ZERO_RESULTS'
  results: Array<{
    formatted_address: string
    geometry: { location: { lat: number; lng: number } }
  }>
  error_message?: string
}> {
  const result = await geocodeAddressServer(address)
  return result
    ? {
        status: 'OK',
        results: [
          {
            formatted_address: result.formattedAddress,
            geometry: { location: { lat: result.latitude, lng: result.longitude } },
          },
        ],
      }
    : { status: 'ZERO_RESULTS', results: [], error_message: `No match for "${address}"` }
}

/**
 * Browser-side place search behind one interface, so the "Where?" box does not care
 * whether suggestions come from our own free Census data or from Google Places.
 * The choice is PLACE_SEARCH_PROVIDER (lib/maps/provider-config.ts), default census.
 * The census adapter never touches Google; the google adapter is the original
 * LocationInput behavior moved here unchanged.
 */
import { initializeGoogleMaps } from '@/lib/google-maps'
import type { PlaceSearchProviderName } from '@/lib/maps/provider-config'

export interface PlaceSuggestion {
  id: string
  /** Full text, e.g. "Somerset, KY"; used as the display name when chosen. */
  description: string
  mainText?: string
  secondaryText?: string
}

export interface ResolvedPlace {
  latitude: number
  longitude: number
  displayName: string
}

export interface PlaceSearchClient {
  /** Milliseconds to wait after the last keystroke before calling suggest. */
  debounceMs: number
  /** Optional warm-up (loads Google); resolves when the client is ready. */
  preload?(): Promise<void>
  suggest(query: string): Promise<PlaceSuggestion[]>
  /** `description` is the suggestion text, used by Google as the display name. */
  resolve(id: string, description?: string): Promise<ResolvedPlace | null>
  /** A "City, ST" style name for a point, or null when none is known. */
  reverse(lat: number, lng: number): Promise<string | null>
}

interface ApiPlace {
  id: string
  label: string
  latitude: number
  longitude: number
}

async function getJson<T>(url: string): Promise<T | null> {
  const response = await fetch(url)
  if (!response.ok) return null
  return (await response.json()) as T
}

export const censusPlaceSearch: PlaceSearchClient = {
  debounceMs: 150,

  async suggest(query) {
    if (query.trim().length < 2) return []
    const data = await getJson<{ places?: ApiPlace[] }>(
      `/api/places/suggest?q=${encodeURIComponent(query.trim())}`
    )
    return (data?.places ?? []).map((place) => {
      // ZIP: "42501 (Pulaski County, KY)" shows as "42501" over "Pulaski County, KY".
      const zip = /^(\d{5}) \((.+)\)$/.exec(place.label)
      if (zip) {
        return { id: place.id, description: place.label, mainText: zip[1], secondaryText: zip[2] }
      }
      const comma = place.label.indexOf(', ')
      return comma === -1
        ? { id: place.id, description: place.label, mainText: place.label }
        : {
            id: place.id,
            description: place.label,
            mainText: place.label.slice(0, comma),
            secondaryText: place.label.slice(comma + 2),
          }
    })
  },

  async resolve(id) {
    const data = await getJson<{ place?: ApiPlace | null }>(
      `/api/places/resolve?id=${encodeURIComponent(id)}`
    )
    const place = data?.place
    return place
      ? { latitude: place.latitude, longitude: place.longitude, displayName: place.label }
      : null
  },

  async reverse(lat, lng) {
    const data = await getJson<{ place?: ApiPlace | null }>(
      `/api/places/reverse?lat=${encodeURIComponent(String(lat))}&lng=${encodeURIComponent(String(lng))}`
    )
    return data?.place?.label ?? null
  },
}

export const googlePlaceSearch: PlaceSearchClient = {
  debounceMs: 0,

  async preload() {
    await initializeGoogleMaps()
  },

  async suggest(query) {
    const { places } = await initializeGoogleMaps()
    const service = new places.AutocompleteService()
    const response = await service.getPlacePredictions({
      input: query,
      componentRestrictions: { country: 'us' },
      types: ['(regions)'],
    })
    return (response?.predictions ?? []).map((prediction) => ({
      id: prediction.place_id,
      description: prediction.description,
      mainText: prediction.structured_formatting?.main_text,
      secondaryText: prediction.structured_formatting?.secondary_text,
    }))
  },

  async resolve(id, description = '') {
    const { places } = await initializeGoogleMaps()
    const place = new places.Place({ id })
    await place.fetchFields({ fields: ['location'] })
    if (!place.location) return null
    return {
      latitude: place.location.lat(),
      longitude: place.location.lng(),
      displayName: description,
    }
  },

  async reverse(lat, lng) {
    const { geocoding } = await initializeGoogleMaps()
    const geocoder = new geocoding.Geocoder()
    const result = await geocoder.geocode({ location: { lat, lng } })
    if (!result.results || result.results.length === 0) return null

    // Most appropriate result is the locality; fall back to the first.
    const best = result.results.find((r) => r.types.includes('locality')) || result.results[0]
    let city = ''
    let state = ''
    for (const component of best.address_components) {
      if (component.types.includes('locality')) city = component.long_name
      if (component.types.includes('administrative_area_level_1')) state = component.short_name
    }
    return city && state ? `${city}, ${state}` : best.formatted_address
  },
}

export function getPlaceSearchClient(name: PlaceSearchProviderName): PlaceSearchClient {
  return name === 'google' ? googlePlaceSearch : censusPlaceSearch
}

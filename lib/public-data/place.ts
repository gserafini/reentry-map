/**
 * Place names to search points, using our own Census places (free; no Google). Used by the agent
 * search endpoint (?near=Benicia, CA) and by town pages for towns with no listings of their own.
 */
import { suggestPlaces, type PlaceResult } from '@/lib/server/place-search'

export const DEFAULT_RADIUS_MILES = 25

/** The best match for a free-text place ("Benicia, CA", "94510", "Solano County, CA"). */
export async function resolvePlaceName(query: string): Promise<PlaceResult | null> {
  const value = query.trim()
  if (!value) return null
  const [first] = await suggestPlaces(value, 1)
  return first ?? null
}

/** A town (or county) of that name in that state, or null when there is none. */
export async function findTown(city: string, stateAbbr: string): Promise<PlaceResult | null> {
  const name = city.trim().toLowerCase()
  const state = stateAbbr.trim().toUpperCase()
  const results = await suggestPlaces(`${city}, ${state}`, 3)
  return (
    results.find(
      (place) =>
        place.state === state &&
        place.kind !== 'state' &&
        place.kind !== 'zip' &&
        place.label.toLowerCase().startsWith(`${name}, `)
    ) ?? null
  )
}

/** The radius search a visitor would get for a place, keeping any extra parameters. */
export function nearbySearchUrl(place: PlaceResult, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams({
    lat: String(place.latitude),
    lng: String(place.longitude),
    distance: String(DEFAULT_RADIUS_MILES),
    locationName: place.label,
    ...extra,
  })
  return `/resources?${params}`
}

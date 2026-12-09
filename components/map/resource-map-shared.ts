// Shared by every map engine (components/map/google, components/map/leaflet): the
// resource shape, props, county outlines, default framing and the safe popup content.
import { getCategoryLabel } from '@/lib/utils/categories'
import { formatDistanceSmart } from '@/lib/utils/distance'
import { getResourceUrl } from '@/lib/utils/resource-url'
import { env } from '@/lib/env'
import type { MapViewportBounds } from '@/lib/utils/map-viewport'
import { getServiceAreaHeading, getServiceAreaSummary } from '@/lib/utils/resource-location'

type ApproximateServiceArea = {
  type?: string | null
  values?: string[] | null
}

export type ResourceMapApproximateFields = {
  county?: string | null
  county_fips?: string | null
  addressType?: string | null
  address_type?: string | null
  serviceArea?: ApproximateServiceArea | null
  service_area?: ApproximateServiceArea | null
}

export interface ResourceMapResource extends ResourceMapApproximateFields {
  id: string
  name: string
  primary_category: string
  address: string
  latitude: number | null
  longitude: number | null
  slug: string | null
  city: string | null
  state: string | null
}

/** One "show this resource on the map" request; bump requestId to repeat it. */
export interface MapFocusRequest {
  resourceId: string
  requestId: number
}

export interface CountyFeature {
  properties: {
    state_code: string
    county_name: string
  }
  geometry: {
    type: string
    coordinates: unknown[]
  }
}

let countyFeatureIndexPromise: Promise<Map<string, CountyFeature>> | null = null

export interface ResourceMapProps {
  /**
   * Resources to display on map
   */
  resources: ResourceMapResource[]

  /**
   * User's current location (center map here)
   */
  userLocation?: { latitude: number; longitude: number } | null

  /**
   * Radius in miles for location-based filtering
   */
  radiusMiles?: number

  /**
   * Explicit viewport bounds to restore from a sharable URL
   */
  viewportBounds?: MapViewportBounds | null

  /**
   * Selected resource ID: its pin is highlighted. Selecting does not move the map;
   * use focusRequest for that.
   */
  selectedResourceId?: string | null

  /**
   * "Show this resource on the map" (a list card's Map button): pan to it, zooming
   * into its cluster when needed, and open its popup. Each new requestId shows it
   * again, even for the same resource. A request made before the pins are drawn
   * is carried out once they are.
   */
  focusRequest?: MapFocusRequest | null

  /**
   * Callback when resource marker is clicked
   */
  onResourceClick?: (resourceId: string) => void

  /**
   * Callback when the user changes the visible map bounds via pan/zoom
   */
  onViewportBoundsChange?: (bounds: MapViewportBounds) => void

  /**
   * Map height (default: '500px')
   */
  height?: string

  /**
   * Always frame the map to the displayed resources, even when a user location
   * is set. Use on place-scoped browse pages (a city / category-in-city / tag
   * page) so a user located elsewhere doesn't pull the map off the place.
   */
  fitToResources?: boolean
}

export function hasValidUserLocation(
  userLocation: ResourceMapProps['userLocation']
): userLocation is { latitude: number; longitude: number } {
  return Boolean(
    userLocation &&
    Number.isFinite(userLocation.latitude) &&
    Number.isFinite(userLocation.longitude)
  )
}

// Default map center (from environment config)
export const DEFAULT_CENTER = {
  lat: env.NEXT_PUBLIC_DEFAULT_LATITUDE,
  lng: env.NEXT_PUBLIC_DEFAULT_LONGITUDE,
}
export const DEFAULT_ZOOM = 12

export function getRadiusZoom(radiusMiles: number | undefined): number | null {
  if (!radiusMiles) return null
  if (radiusMiles <= 2) return 14
  if (radiusMiles <= 5) return 12
  if (radiusMiles <= 10) return 11
  if (radiusMiles <= 25) return 10
  return 9
}

function normalizeCountyName(county: string | null | undefined): string {
  return (county || '')
    .trim()
    .toLowerCase()
    .replace(/\b(county|parish|borough|census area|municipality|municipio|city and borough)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function normalizeCountyKey(
  state: string | null | undefined,
  county: string | null | undefined
): string {
  return `${(state || '').trim().toUpperCase()}::${normalizeCountyName(county)}`
}

export async function loadCountyFeatureIndex(): Promise<Map<string, CountyFeature>> {
  if (!countyFeatureIndexPromise) {
    countyFeatureIndexPromise = fetch('/data/us-counties.geojson')
      .then(async (response) => {
        if (!response.ok) {
          throw new Error('Failed to load county GeoJSON')
        }

        const geojson = (await response.json()) as {
          features?: CountyFeature[]
        }
        const index = new Map<string, CountyFeature>()

        for (const feature of geojson.features || []) {
          index.set(
            normalizeCountyKey(feature.properties.state_code, feature.properties.county_name),
            feature
          )
        }

        return index
      })
      .catch((error) => {
        countyFeatureIndexPromise = null
        throw error
      })
  }

  return countyFeatureIndexPromise
}

/**
 * Popup for a map marker or coverage area. Built from DOM nodes with
 * textContent so listing text can never become markup (B096).
 */
export function buildInfoContent(
  resource: ResourceMapResource,
  distance: number | null,
  approximateLabel?: string | null
): HTMLElement {
  const categoryLabel = getCategoryLabel(
    resource.primary_category as Parameters<typeof getCategoryLabel>[0]
  )
  const resourceUrl = getResourceUrl(resource)
  const serviceAreaHeading = getServiceAreaHeading(resource)
  const serviceAreaSummary = getServiceAreaSummary(resource)
  const isApproximate = Boolean(approximateLabel)
  const detailStyle = 'margin: 4px 0; color: #666; font-size: 14px;'

  const el = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    style: string,
    ...children: (Node | string)[]
  ) => {
    const node = document.createElement(tag)
    node.setAttribute('style', style)
    for (const child of children) node.append(child)
    return node
  }
  const strong = (text: string) => el('strong', '', text)

  const container = el('div', 'padding: 8px; min-width: 200px; max-width: 320px;')
  const titleLink = el('a', 'text-decoration: none; color: inherit;')
  titleLink.setAttribute('href', resourceUrl)
  titleLink.append(
    el(
      'h3',
      'margin: 0 0 8px 0; font-size: 16px; font-weight: 600; color: inherit;',
      resource.name || ''
    )
  )
  container.append(titleLink)
  container.append(
    el(
      'p',
      'margin: 0 0 4px 0; color: #666; font-size: 14px;',
      strong('Category:'),
      ` ${categoryLabel}`
    )
  )
  if (serviceAreaHeading) container.append(el('p', detailStyle, strong(serviceAreaHeading)))
  if (serviceAreaSummary) container.append(el('p', detailStyle, serviceAreaSummary))
  if (approximateLabel) {
    container.append(
      el('p', detailStyle, strong('Map:'), ` ${approximateLabel}, not a street address`)
    )
  }
  if (!isApproximate && resource.address) container.append(el('p', detailStyle, resource.address))
  if (distance !== null) {
    container.append(el('p', detailStyle, strong(formatDistanceSmart(distance)), ' away'))
  }
  const detailsLink = el(
    'a',
    'display: inline-block; margin-top: 8px; color: #1976d2; text-decoration: none; font-weight: 500;',
    'View Details →'
  )
  detailsLink.setAttribute('href', resourceUrl)
  detailsLink.addEventListener('click', (event) => event.stopPropagation())
  container.append(detailsLink)
  return container
}

/**
 * Statewide and nationwide services cover the whole map; drawing them around their office
 * city (a Lubbock circle for a national hotline) only drags the frame across the country.
 * They stay in the list ("Services covering this area"), not on the local map.
 */
export function isWideAreaResource(resource: ResourceMapResource): boolean {
  const type = (resource.serviceArea?.type || resource.service_area?.type || '').toLowerCase()
  return type === 'statewide' || type === 'nationwide'
}

// Shared by every map engine for the single-listing map: props, service-area payload,
// and which drawing (pin, outline, approximate circle) a listing gets.
import type { Resource } from '@/lib/types/database'
import { getResourceServiceArea, normalizeAddressType } from '@/lib/utils/resource-location'

export interface SingleResourceMapProps {
  /**
   * Resource to display on map
   */
  resource: Resource

  /**
   * Map height (default: '400px')
   */
  height?: string

  /**
   * Show info window by default
   */
  showInfo?: boolean
}

export const DEFAULT_ZOOM = 15
export const APPROXIMATE_LOCATION_ZOOM = 10

/** Response of GET /api/resources/[id]/service-area (Census boundaries). */
export interface ServiceAreaBoundaryPayload {
  kind: string
  label: string
  areas: { name: string; kind: string; geoid: string }[]
  unresolved: string[]
  bbox: [number, number, number, number] | null
  geojson: object | null
}

export type BoundaryState =
  | { status: 'not-needed' }
  | { status: 'loading' }
  | { status: 'ready'; payload: ServiceAreaBoundaryPayload | null }

export type ApproximateServiceArea = {
  type?: string | null
  values?: string[] | null
}

export type ResourceWithApproximateFields = Resource & {
  addressType?: string | null
  address_type?: string | null
  serviceArea?: ApproximateServiceArea | null
  service_area?: ApproximateServiceArea | null
}

export function hasValidCoordinates(
  resource: Pick<Resource, 'latitude' | 'longitude'>
): resource is Pick<Resource, 'latitude' | 'longitude'> & {
  latitude: number
  longitude: number
} {
  return Number.isFinite(resource.latitude) && Number.isFinite(resource.longitude)
}

export function getMapZoom(resource: Resource): number {
  const approximateLocation = getApproximateLocationPresentation(resource)
  if (approximateLocation) {
    return approximateLocation.zoom
  }

  return DEFAULT_ZOOM
}

/** Non-physical services with a named, non-national service area get a drawn boundary. */
export function needsServiceAreaBoundary(resource: Resource): boolean {
  const withFields = resource as ResourceWithApproximateFields
  const addressType = normalizeAddressType(withFields.addressType ?? withFields.address_type)
  if (addressType === 'physical') return false
  const serviceArea = getResourceServiceArea(withFields)
  return Boolean(serviceArea?.values?.length) && serviceArea?.type?.toLowerCase() !== 'nationwide'
}

export function hasDrawableBoundary(
  payload: ServiceAreaBoundaryPayload | null | undefined
): payload is ServiceAreaBoundaryPayload & {
  bbox: [number, number, number, number]
  geojson: object
} {
  return Boolean(payload?.geojson && payload.bbox && payload.bbox.every(Number.isFinite))
}

export function getApproximateLocationPresentation(resource: Resource): {
  label: string
  radiusMeters: number
  zoom: number
} | null {
  const resourceWithApproximateFields = resource as ResourceWithApproximateFields
  const addressType = normalizeAddressType(
    resourceWithApproximateFields.addressType ?? resourceWithApproximateFields.address_type
  )

  if (addressType === 'physical') {
    return null
  }

  const serviceAreaType = (
    resourceWithApproximateFields.serviceArea?.type ||
    resourceWithApproximateFields.service_area?.type ||
    'city'
  ).toLowerCase()

  switch (serviceAreaType) {
    case 'county':
      return { label: 'Approximate county-level location', radiusMeters: 20000, zoom: 9 }
    case 'region':
      return { label: 'Approximate regional location', radiusMeters: 45000, zoom: 8 }
    case 'statewide':
      return { label: 'Approximate statewide anchor location', radiusMeters: 120000, zoom: 7 }
    case 'nationwide':
      return { label: 'Approximate anchor location', radiusMeters: 250000, zoom: 5 }
    case 'city':
    default:
      return {
        label: 'Approximate city-level location',
        radiusMeters: 10000,
        zoom: APPROXIMATE_LOCATION_ZOOM,
      }
  }
}

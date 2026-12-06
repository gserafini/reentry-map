'use client'

import { useEffect, useRef, useState } from 'react'
import { Box, CircularProgress, Alert } from '@mui/material'
import type { Resource, ResourceCategory } from '@/lib/types/database'
import { initializeGoogleMaps } from '@/lib/google-maps'
import { createCategoryMarkerElement } from '@/lib/utils/map-marker-icon'
import { getResourceServiceArea, normalizeAddressType } from '@/lib/utils/resource-location'

interface SingleResourceMapProps {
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

const DEFAULT_ZOOM = 15
const APPROXIMATE_LOCATION_ZOOM = 10

/** Response of GET /api/resources/[id]/service-area (Census boundaries). */
export interface ServiceAreaBoundaryPayload {
  kind: string
  label: string
  areas: { name: string; kind: string; geoid: string }[]
  unresolved: string[]
  bbox: [number, number, number, number] | null
  geojson: object | null
}

type BoundaryState =
  | { status: 'not-needed' }
  | { status: 'loading' }
  | { status: 'ready'; payload: ServiceAreaBoundaryPayload | null }

type ApproximateServiceArea = {
  type?: string | null
  values?: string[] | null
}

type ResourceWithApproximateFields = Resource & {
  addressType?: string | null
  address_type?: string | null
  serviceArea?: ApproximateServiceArea | null
  service_area?: ApproximateServiceArea | null
}

function hasValidCoordinates(resource: Pick<Resource, 'latitude' | 'longitude'>): resource is Pick<
  Resource,
  'latitude' | 'longitude'
> & {
  latitude: number
  longitude: number
} {
  return Number.isFinite(resource.latitude) && Number.isFinite(resource.longitude)
}

function getMapZoom(resource: Resource): number {
  const approximateLocation = getApproximateLocationPresentation(resource)
  if (approximateLocation) {
    return approximateLocation.zoom
  }

  return DEFAULT_ZOOM
}

/** Non-physical services with a named, non-national service area get a drawn boundary. */
function needsServiceAreaBoundary(resource: Resource): boolean {
  const withFields = resource as ResourceWithApproximateFields
  const addressType = normalizeAddressType(withFields.addressType ?? withFields.address_type)
  if (addressType === 'physical') return false
  const serviceArea = getResourceServiceArea(withFields)
  return Boolean(serviceArea?.values?.length) && serviceArea?.type?.toLowerCase() !== 'nationwide'
}

function hasDrawableBoundary(
  payload: ServiceAreaBoundaryPayload | null | undefined
): payload is ServiceAreaBoundaryPayload & {
  bbox: [number, number, number, number]
  geojson: object
} {
  return Boolean(payload?.geojson && payload.bbox && payload.bbox.every(Number.isFinite))
}

function getApproximateLocationPresentation(resource: Resource): {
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

// Room for the "Shaded area" label at the top and Google's attribution bar at the bottom.
const BOUNDARY_PADDING = { top: 44, right: 14, bottom: 30, left: 14 }

function mercatorY(latitude: number): number {
  const sin = Math.sin((Math.max(-85.05112878, Math.min(85.05112878, latitude)) * Math.PI) / 180)
  return 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)
}

/** Center and fractional zoom that show the whole bbox inside the padded frame. */
export function fitBoundsView(
  bbox: [number, number, number, number],
  width: number,
  height: number,
  padding: { top: number; right: number; bottom: number; left: number }
): { center: { lat: number; lng: number }; zoom: number } {
  const [west, south, east, north] = bbox
  const spanX = ((east - west) / 360) * 256
  const spanY = (mercatorY(south) - mercatorY(north)) * 256
  const usableWidth = Math.max(1, width - padding.left - padding.right)
  const usableHeight = Math.max(1, height - padding.top - padding.bottom)
  const zoom = Math.max(
    2,
    Math.min(18, Math.log2(Math.min(usableWidth / spanX, usableHeight / spanY)))
  )
  const scale = 256 * 2 ** zoom
  // Shift the center so the area sits in the middle of the padded frame.
  const centerX = (((west + east) / 2 + 180) / 360) * scale + (padding.right - padding.left) / 2
  const centerY =
    ((mercatorY(north) + mercatorY(south)) / 2) * scale + (padding.bottom - padding.top) / 2
  const lng = (centerX / scale) * 360 - 180
  const n = Math.PI - (2 * Math.PI * centerY) / scale
  const lat = (180 / Math.PI) * Math.atan(Math.sinh(n))
  return { center: { lat, lng }, zoom }
}

function escapeHtml(value: string | null | undefined): string {
  return String(value ?? '').replace(
    /[&<>"']/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!
  )
}

/**
 * SingleResourceMap component
 * Shows a building with its pin, or a non-physical service's actual service
 * area (county, city or state outline from Census boundaries). Falls back to an
 * honestly labeled approximate circle only when the area cannot be resolved.
 */
export function SingleResourceMap({
  resource,
  height = '400px',
  showInfo = false,
}: SingleResourceMapProps) {
  const hasCoordinates = hasValidCoordinates(resource)
  const wantsBoundary = needsServiceAreaBoundary(resource)
  const approximateLocation = getApproximateLocationPresentation(resource)
  const mapRef = useRef<HTMLDivElement>(null)
  const mapInstanceRef = useRef<google.maps.Map | null>(null)
  const markerRef = useRef<google.maps.marker.AdvancedMarkerElement | null>(null)
  const approximateCircleRef = useRef<google.maps.Circle | null>(null)
  const infoWindowRef = useRef<google.maps.InfoWindow | null>(null)

  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [isMounted, setIsMounted] = useState(false)
  const [boundary, setBoundary] = useState<BoundaryState>(
    wantsBoundary ? { status: 'loading' } : { status: 'not-needed' }
  )

  const boundaryPayload = boundary.status === 'ready' ? boundary.payload : null
  const drawBoundary = hasDrawableBoundary(boundaryPayload)
  const boundaryPending = boundary.status === 'loading'
  const canShowMap = drawBoundary || hasCoordinates

  // Wait for client-side hydration to complete
  useEffect(() => {
    setIsMounted(true)
  }, [])

  // Fetch the service area outline for non-physical services.
  useEffect(() => {
    if (!wantsBoundary) {
      setBoundary({ status: 'not-needed' })
      return
    }
    let active = true
    setBoundary({ status: 'loading' })
    fetch(`/api/resources/${resource.id}/service-area`)
      .then(async (response) =>
        response.ok ? ((await response.json()) as ServiceAreaBoundaryPayload) : null
      )
      .catch(() => null)
      .then((payload) => {
        if (active) setBoundary({ status: 'ready', payload })
      })
    return () => {
      active = false
    }
  }, [resource.id, wantsBoundary])

  // Initialize map
  useEffect(() => {
    if (!isMounted || boundaryPending || !canShowMap) return

    let isComponentMounted = true

    async function initMap() {
      if (!mapRef.current) {
        return
      }

      try {
        setIsLoading(true)
        setError(null)

        // Load Google Maps libraries
        await initializeGoogleMaps()

        if (!isComponentMounted) {
          return
        }

        const containerWidth = mapRef.current.clientWidth
        const containerHeight = mapRef.current.clientHeight
        // An exact fractional view: Google's fitBounds can overshoot with fractional zoom.
        const boundaryView =
          drawBoundary && containerWidth > 0 && containerHeight > 0
            ? fitBoundsView(boundaryPayload.bbox, containerWidth, containerHeight, BOUNDARY_PADDING)
            : null
        const center = boundaryView
          ? boundaryView.center
          : hasCoordinates
            ? { lat: resource.latitude as number, lng: resource.longitude as number }
            : drawBoundary
              ? {
                  lat: (boundaryPayload.bbox[1] + boundaryPayload.bbox[3]) / 2,
                  lng: (boundaryPayload.bbox[0] + boundaryPayload.bbox[2]) / 2,
                }
              : { lat: 39.8, lng: -98.6 }
        const zoom = boundaryView ? boundaryView.zoom : getMapZoom(resource)

        // Create map instance with Map ID for Advanced Markers
        const map = new google.maps.Map(mapRef.current, {
          center,
          zoom,
          mapId: 'e3b80f3f5c95c2958f1264e8', // Map ID for Advanced Markers
          mapTypeControl: false,
          streetViewControl: !drawBoundary,
          fullscreenControl: true,
          zoomControl: true,
          // The pan pad crowds a small embedded map; dragging and zoom buttons remain.
          cameraControl: false,
          gestureHandling: 'cooperative',
          // Lets a drawn service area fill the frame instead of snapping a level out.
          isFractionalZoomEnabled: drawBoundary,
        })

        mapInstanceRef.current = map

        if (drawBoundary) {
          map.data.addGeoJson(boundaryPayload.geojson)
          map.data.setStyle({
            fillColor: '#1976d2',
            fillOpacity: 0.14,
            strokeColor: '#0d47a1',
            strokeOpacity: 0.9,
            strokeWeight: 2,
            clickable: false,
          })
          if (!boundaryView) {
            const [west, south, east, north] = boundaryPayload.bbox
            map.fitBounds({ west, south, east, north }, BOUNDARY_PADDING)
          } else {
            // Raster maps (no WebGL) cannot show fractional zoom and round it, which
            // can clip the outline; step down to the whole level that still fits.
            const keepWholeAreaOnRaster = () => {
              const renderingType = map.getRenderingType?.()
              if (renderingType && renderingType === google.maps.RenderingType?.RASTER) {
                map.setZoom(Math.floor(boundaryView.zoom))
              }
            }
            map.addListener?.('renderingtype_changed', keepWholeAreaOnRaster)
            keepWholeAreaOnRaster()
          }
        }

        // Create info window (for showing resource info on click)
        infoWindowRef.current = new google.maps.InfoWindow()

        setIsLoading(false)
      } catch (err) {
        console.error('[SingleResourceMap] Error initializing Google Maps:', err)
        if (isComponentMounted) {
          setError(
            err instanceof Error
              ? err.message
              : 'Failed to load map. Please check your internet connection and try again.'
          )
          setIsLoading(false)
        }
      }
    }

    initMap()

    return () => {
      isComponentMounted = false
    }
    // boundaryPayload is stable once loaded; drawBoundary derives from it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resource, isMounted, hasCoordinates, boundaryPending, canShowMap, drawBoundary])

  // Create marker (building) or approximate circle (unresolved area) when map is ready
  useEffect(() => {
    if (!hasCoordinates || drawBoundary || !mapInstanceRef.current || isLoading) return

    const map = mapInstanceRef.current

    // Clear existing marker
    if (markerRef.current) {
      markerRef.current.map = null
    }
    if (approximateCircleRef.current) {
      approximateCircleRef.current.setMap(null)
    }

    const position = {
      lat: resource.latitude,
      lng: resource.longitude,
    }

    // Build info window content
    const infoContent = `
      <div style="padding: 12px; min-width: 250px; max-width: 300px;">
        <h3 style="margin: 0 0 8px 0; font-size: 18px; font-weight: 600; color: #1a1a1a;">
          ${escapeHtml(resource.name)}
        </h3>
        <p style="margin: 0 0 8px 0; color: #666; font-size: 14px;">
          <strong>Category:</strong> ${escapeHtml(resource.primary_category)}
        </p>
        ${
          approximateLocation
            ? `<p style="margin: 0 0 8px 0; color: #666; font-size: 14px;">
          <strong>Map:</strong> ${escapeHtml(approximateLocation.label)}, not a street address
        </p>`
            : ''
        }
        <p style="margin: 0; color: #666; font-size: 14px;">
          ${escapeHtml(resource.address)}
        </p>
      </div>
    `

    if (approximateLocation) {
      const circle = new google.maps.Circle({
        map,
        center: position,
        radius: approximateLocation.radiusMeters,
        strokeColor: '#1976d2',
        strokeOpacity: 0.85,
        strokeWeight: 2,
        fillColor: '#64b5f6',
        fillOpacity: 0.2,
        clickable: true,
      })

      approximateCircleRef.current = circle

      circle.addListener('click', () => {
        if (!infoWindowRef.current) return
        infoWindowRef.current.setContent(infoContent)
        infoWindowRef.current.setPosition(position)
        infoWindowRef.current.open({
          map,
        })
      })

      if (showInfo && infoWindowRef.current) {
        infoWindowRef.current.setContent(infoContent)
        infoWindowRef.current.setPosition(position)
        infoWindowRef.current.open({
          map,
        })
      }

      return
    }

    // Create custom marker element with category icon
    const markerElement = createCategoryMarkerElement(
      resource.primary_category as ResourceCategory,
      {
        size: 48, // Slightly larger for detail page
        selected: false,
      }
    )

    // Create Advanced Marker
    const marker = new google.maps.marker.AdvancedMarkerElement({
      map,
      position,
      title: resource.name,
      content: markerElement,
    })

    markerRef.current = marker

    // Add click listener to show info window
    marker.addListener('click', () => {
      if (!infoWindowRef.current) return
      infoWindowRef.current.setContent(infoContent)
      infoWindowRef.current.open({
        map,
        anchor: marker,
      })
    })

    // Show info window on mount if requested
    if (showInfo && infoWindowRef.current) {
      infoWindowRef.current.setContent(infoContent)
      infoWindowRef.current.open({
        map,
        anchor: marker,
      })
    }
  }, [resource, isLoading, showInfo, hasCoordinates, drawBoundary, approximateLocation])

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (markerRef.current) {
        markerRef.current.map = null
      }
      if (approximateCircleRef.current) {
        approximateCircleRef.current.setMap(null)
      }
    }
  }, [])

  if (!boundaryPending && !canShowMap) {
    return (
      <Box
        sx={{
          height,
          width: '100%',
          borderRadius: 2,
          overflow: 'hidden',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          bgcolor: 'background.paper',
          p: 2,
        }}
      >
        <Alert severity="info" sx={{ width: '100%' }}>
          A precise map pin isn&apos;t available for this resource. Use the contact details to
          confirm where to go.
        </Alert>
      </Box>
    )
  }

  const unresolved = drawBoundary ? boundaryPayload.unresolved.filter(Boolean) : []

  return (
    <Box sx={{ position: 'relative', height, width: '100%', borderRadius: 2, overflow: 'hidden' }}>
      {/* Map div - ALWAYS rendered so ref is available */}
      <Box ref={mapRef} sx={{ height: '100%', width: '100%' }} />

      {!isLoading && !error && drawBoundary && (
        <Alert
          severity="info"
          icon={false}
          sx={{
            position: 'absolute',
            top: 8,
            left: 8,
            right: 56,
            zIndex: 1,
            py: 0,
            px: 1.25,
            bgcolor: 'rgba(255,255,255,0.94)',
            color: 'text.primary',
            fontSize: '0.875rem',
          }}
        >
          <span>Shaded area: {boundaryPayload.label}</span>
          {unresolved.length > 0 && (
            <span style={{ display: 'block' }}>
              Also serves {unresolved.join(', ')} (not drawn)
            </span>
          )}
        </Alert>
      )}

      {!isLoading && !error && !drawBoundary && approximateLocation && (
        <Alert
          severity="info"
          sx={{
            position: 'absolute',
            top: 12,
            left: 12,
            right: 12,
            zIndex: 1,
            bgcolor: 'rgba(255,255,255,0.92)',
          }}
        >
          {approximateLocation.label}, not a street address
        </Alert>
      )}

      {/* Loading overlay - shown on top */}
      {(isLoading || boundaryPending) && !error && (
        <Box
          sx={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            bgcolor: 'background.paper',
            zIndex: 1,
          }}
        >
          <CircularProgress />
        </Box>
      )}

      {/* Error overlay */}
      {error && (
        <Box
          sx={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            bgcolor: 'background.paper',
            p: 2,
            zIndex: 1,
          }}
        >
          <Alert severity="error" sx={{ width: '100%' }}>
            {error}
          </Alert>
        </Box>
      )}
    </Box>
  )
}

export default SingleResourceMap

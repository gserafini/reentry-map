'use client'

import { useEffect, useRef, useState } from 'react'
import { Box, CircularProgress, Alert } from '@mui/material'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type { ResourceCategory } from '@/lib/types/database'
import { createCategoryMarkerElement } from '@/lib/utils/map-marker-icon'
import { useMapProvider } from '../MapProviderContext'
import {
  getApproximateLocationPresentation,
  getMapZoom,
  hasDrawableBoundary,
  hasValidCoordinates,
  needsServiceAreaBoundary,
  type BoundaryState,
  type ServiceAreaBoundaryPayload,
  type SingleResourceMapProps,
} from '../single-map-shared'

const MARKER_SIZE = 48
const AREA_STYLE: L.PathOptions = {
  color: '#0d47a1',
  opacity: 0.9,
  weight: 2,
  fillColor: '#1976d2',
  fillOpacity: 0.14,
}

/**
 * Leaflet engine for the single-listing map (MAP_PROVIDER=leaflet, the default): the
 * building's pin, the whole matched service area, or an honestly labeled approximate circle.
 */
export function LeafletSingleResourceMap({ resource, height = '400px' }: SingleResourceMapProps) {
  const { tiles } = useMapProvider()
  const hasCoordinates = hasValidCoordinates(resource)
  const wantsBoundary = needsServiceAreaBoundary(resource)
  const approximateLocation = getApproximateLocationPresentation(resource)
  const mapRef = useRef<HTMLDivElement>(null)
  const [boundary, setBoundary] = useState<BoundaryState>(
    wantsBoundary ? { status: 'loading' } : { status: 'not-needed' }
  )
  const [error, setError] = useState<string | null>(null)

  const boundaryPayload = boundary.status === 'ready' ? boundary.payload : null
  const drawBoundary = hasDrawableBoundary(boundaryPayload)
  const boundaryPending = boundary.status === 'loading'
  const canShowMap = drawBoundary || hasCoordinates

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

  useEffect(() => {
    if (!mapRef.current || boundaryPending || !canShowMap) return
    let map: L.Map | null = null
    try {
      map = L.map(mapRef.current, {
        zoomControl: true,
        scrollWheelZoom: false,
        zoomSnap: 0.25,
      })
      L.tileLayer(tiles.url, { attribution: tiles.attribution, maxZoom: tiles.maxZoom }).addTo(map)
      const activeMap = map
      activeMap.on('click', () => activeMap.scrollWheelZoom.enable())

      if (drawBoundary) {
        const [west, south, east, north] = boundaryPayload.bbox
        L.geoJSON(boundaryPayload.geojson as GeoJSON.GeoJsonObject, {
          style: AREA_STYLE,
          interactive: false,
        }).addTo(map)
        // Room for the "Shaded area" label at the top and the attribution at the bottom.
        map.fitBounds(
          [
            [south, west],
            [north, east],
          ],
          { paddingTopLeft: [14, 44], paddingBottomRight: [14, 30] }
        )
      } else if (approximateLocation) {
        const center: L.LatLngTuple = [resource.latitude as number, resource.longitude as number]
        const circle = L.circle(center, { ...AREA_STYLE, radius: approximateLocation.radiusMeters })
        circle.addTo(map)
        map.fitBounds(circle.getBounds(), { padding: [16, 16] })
      } else {
        const position: L.LatLngTuple = [resource.latitude as number, resource.longitude as number]
        map.setView(position, getMapZoom(resource) + 1)
        L.marker(position, {
          icon: L.divIcon({
            html: createCategoryMarkerElement(resource.primary_category as ResourceCategory, {
              size: MARKER_SIZE,
              selected: false,
            }),
            className: 'reentry-map-marker',
            iconSize: [MARKER_SIZE, MARKER_SIZE * 1.5],
            iconAnchor: [MARKER_SIZE / 2, MARKER_SIZE * 1.5],
          }),
          title: resource.name,
          alt: resource.name,
          keyboard: false,
        }).addTo(map)
      }
    } catch (err) {
      console.error('[SingleResourceMap] Error initializing the map:', err)
      setError('Failed to load map. Please check your internet connection and try again.')
    }
    return () => {
      map?.remove()
    }
    // boundaryPayload is stable once loaded; drawBoundary derives from it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resource, boundaryPending, canShowMap, drawBoundary, tiles])

  if (!boundaryPending && !canShowMap) {
    return (
      <Box
        sx={{
          height,
          width: '100%',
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
    <Box sx={{ position: 'relative', height, width: '100%', overflow: 'hidden' }}>
      <Box
        ref={mapRef}
        data-map-engine="leaflet"
        sx={{
          height: '100%',
          width: '100%',
          '& .reentry-map-marker': { background: 'none', border: 'none' },
        }}
      />

      {!boundaryPending && !error && drawBoundary && (
        <Alert
          severity="info"
          icon={false}
          sx={{
            position: 'absolute',
            top: 8,
            left: 56,
            right: 8,
            zIndex: 500,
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

      {!boundaryPending && !error && !drawBoundary && approximateLocation && (
        <Alert
          severity="info"
          sx={{
            position: 'absolute',
            top: 8,
            left: 56,
            right: 8,
            zIndex: 500,
            bgcolor: 'rgba(255,255,255,0.92)',
          }}
        >
          {approximateLocation.label}, not a street address
        </Alert>
      )}

      {boundaryPending && !error && (
        <Box
          sx={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            bgcolor: 'background.paper',
            zIndex: 500,
          }}
        >
          <CircularProgress />
        </Box>
      )}

      {error && (
        <Box
          sx={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            bgcolor: 'background.paper',
            p: 2,
            zIndex: 500,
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

export default LeafletSingleResourceMap

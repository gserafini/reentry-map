'use client'

import { useEffect, useRef, useState } from 'react'
import { Box, Typography, CircularProgress, Button, Alert } from '@mui/material'
import { MapOutlined, ListAlt } from '@mui/icons-material'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import 'leaflet.markercluster/dist/MarkerCluster.css'
import 'leaflet.markercluster/dist/MarkerCluster.Default.css'
import { calculateDistance } from '@/lib/utils/distance'
import { createCategoryMarkerElement } from '@/lib/utils/map-marker-icon'
import type { ResourceCategory } from '@/lib/types/database'
import { normalizeViewportBounds } from '@/lib/utils/map-viewport'
import { shouldAutoFitBounds, shouldPanToUserLocation } from '@/lib/utils/map-framing'
import {
  getApproximateLocationPresentation,
  getResourceServiceArea,
} from '@/lib/utils/resource-location'
import { useMapProvider } from '../MapProviderContext'
import {
  buildInfoContent,
  DEFAULT_CENTER,
  DEFAULT_ZOOM,
  getRadiusZoom,
  hasValidUserLocation,
  isWideAreaResource,
  loadCountyFeatureIndex,
  normalizeCountyKey,
  type CountyFeature,
  type ResourceMapProps,
} from '../resource-map-shared'

const MARKER_SIZE = 40
const FIT_PADDING: L.PointExpression = [50, 50]
const MAX_FIT_ZOOM = 15
/** Zoom for showing a pin that is hidden in a cluster: a neighborhood, not street level. */
const FOCUS_ZOOM = 15

interface OverlayAction {
  position: L.LatLngTuple
  /** Opens the popup without reporting a click (the list asked to show it). */
  showInfo: () => void
  /** Exact pins only; service areas have none. */
  marker?: L.Marker
  category?: string
}

type ClusterGroup = L.LayerGroup & {
  addLayers: (layers: L.Layer[]) => void
  hasLayer: (layer: L.Layer) => boolean
  getVisibleParent: (marker: L.Marker) => (L.Layer & { spiderfy?: () => void }) | null
  /** markercluster's own state; its zoomToShowLayer reads it the same way. */
  _inZoomAnimation?: number
}

/** True when the pin is folded into a cluster bubble at this zoom (markercluster tree). */
function isClusteredAt(marker: L.Marker, zoom: number): boolean {
  const parent = (marker as unknown as { __parent?: { _zoom?: number } }).__parent
  return typeof parent?._zoom === 'number' && parent._zoom >= Math.round(zoom)
}

/** leaflet.markercluster extends the global L, so expose it before loading the plugin. */
async function loadMarkerCluster(): Promise<boolean> {
  try {
    ;(window as unknown as { L: typeof L }).L = L
    await import('leaflet.markercluster')
    return (
      typeof (L as unknown as { markerClusterGroup?: unknown }).markerClusterGroup === 'function'
    )
  } catch {
    return false
  }
}

function categoryIcon(category: string, selected: boolean): L.DivIcon {
  return L.divIcon({
    html: createCategoryMarkerElement(category as ResourceCategory, {
      size: MARKER_SIZE,
      selected,
    }),
    className: 'reentry-map-marker',
    iconSize: [MARKER_SIZE, MARKER_SIZE * 1.5],
    iconAnchor: [MARKER_SIZE / 2, MARKER_SIZE * 1.5],
    popupAnchor: [0, -MARKER_SIZE * 1.4],
  })
}

/**
 * Popups fit beside the zoom buttons (top left). On a phone-width map the default
 * 320px popup is wider than the room left, so the buttons covered its left edge.
 */
function popupOptions(map: L.Map): L.PopupOptions {
  return {
    maxWidth: Math.max(200, Math.min(320, map.getSize().x - 110)),
    autoPanPaddingTopLeft: [52, 12],
  }
}

const AREA_STYLE: L.PathOptions = {
  color: '#1976d2',
  opacity: 0.9,
  weight: 2,
  fillColor: '#64b5f6',
  fillOpacity: 0.18,
}

/**
 * Leaflet engine for ResourceMap (MAP_PROVIDER=leaflet, the default): free OpenStreetMap
 * tiles, the same markers, county outlines, popups and viewport behavior as the Google engine.
 */
export function LeafletResourceMap({
  resources,
  userLocation,
  radiusMiles,
  viewportBounds,
  selectedResourceId,
  focusRequest,
  onResourceClick,
  onViewportBoundsChange,
  height = '500px',
  fitToResources = false,
}: ResourceMapProps) {
  const { tiles } = useMapProvider()
  const mapRef = useRef<HTMLDivElement>(null)
  const mapInstanceRef = useRef<L.Map | null>(null)
  const overlayLayerRef = useRef<L.LayerGroup | null>(null)
  const overlayActionsRef = useRef<Map<string, OverlayAction>>(new Map())
  const userMarkerRef = useRef<L.CircleMarker | null>(null)
  const radiusCircleRef = useRef<L.Circle | null>(null)
  const pendingViewportSyncRef = useRef(false)
  const suppressViewportSyncRef = useRef(false)
  const userAdjustedViewportRef = useRef(false)
  const onResourceClickRef = useRef(onResourceClick)
  const onViewportBoundsChangeRef = useRef(onViewportBoundsChange)
  const lastFramingResourcesRef = useRef<typeof resources | null>(null)
  const lastFramingScopeRef = useRef<string | null>(null)
  const clusterReadyRef = useRef<Promise<boolean> | null>(null)
  const clusterGroupRef = useRef<ClusterGroup | null>(null)
  const selectedResourceIdRef = useRef<string | null>(selectedResourceId ?? null)
  const highlightedIdRef = useRef<string | null>(null)
  const pendingFocusRef = useRef<string | null>(null)
  const focusMoveEndRef = useRef<(() => void) | null>(null)

  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const validUserLocation = hasValidUserLocation(userLocation)
  const userLatitude = validUserLocation ? userLocation.latitude : null
  const userLongitude = validUserLocation ? userLocation.longitude : null
  const viewportNorth = viewportBounds?.north ?? null
  const viewportSouth = viewportBounds?.south ?? null
  const viewportEast = viewportBounds?.east ?? null
  const viewportWest = viewportBounds?.west ?? null
  const hasViewportBounds =
    viewportNorth !== null &&
    viewportSouth !== null &&
    viewportEast !== null &&
    viewportWest !== null
  const radiusZoom = getRadiusZoom(radiusMiles)

  useEffect(() => {
    onResourceClickRef.current = onResourceClick
  }, [onResourceClick])

  /** Carry out a pending "show on map" request once its pin or area is drawn. */
  const showPendingFocus = () => {
    const map = mapInstanceRef.current
    const id = pendingFocusRef.current
    const action = id ? overlayActionsRef.current.get(id) : undefined
    if (!map || !action) return
    pendingFocusRef.current = null
    if (focusMoveEndRef.current) map.off('moveend', focusMoveEndRef.current)
    focusMoveEndRef.current = null

    const marker = action.marker
    const cluster =
      marker && clusterGroupRef.current?.hasLayer(marker) ? clusterGroupRef.current : null
    // Keep the visitor's zoom unless the pin is folded into a cluster bubble.
    const zoom =
      cluster && marker && isClusteredAt(marker, map.getZoom())
        ? Math.max(map.getZoom(), FOCUS_ZOOM)
        : map.getZoom()
    // Pins that share a building stay clustered at any zoom: spread them out instead
    // of zooming to street level (markercluster's zoomToShowLayer does the latter).
    const reveal = () => {
      if (!cluster || !marker || map.hasLayer(marker)) return action.showInfo()
      if (cluster._inZoomAnimation) {
        cluster.once('animationend', reveal)
        return
      }
      const parent = cluster.getVisibleParent(marker)
      if (parent && parent !== marker && parent.spiderfy) {
        cluster.once('spiderfied', action.showInfo)
        parent.spiderfy()
      } else {
        action.showInfo()
      }
    }
    const onMoveEnd = () => {
      focusMoveEndRef.current = null
      reveal()
    }
    focusMoveEndRef.current = onMoveEnd
    map.once('moveend', onMoveEnd)
    // A zoom here is ours, not the visitor's: no "Search this map area" for it.
    if (zoom !== map.getZoom()) suppressViewportSyncRef.current = true
    map.setView(action.position, zoom)
  }

  useEffect(() => {
    onViewportBoundsChangeRef.current = onViewportBoundsChange
  }, [onViewportBoundsChange])

  // Initialize the map once.
  useEffect(() => {
    if (!mapRef.current || mapInstanceRef.current) return
    try {
      const center: L.LatLngExpression = validUserLocation
        ? [userLatitude!, userLongitude!]
        : [DEFAULT_CENTER.lat, DEFAULT_CENTER.lng]
      const map = L.map(mapRef.current, {
        center,
        zoom: validUserLocation && radiusZoom !== null ? radiusZoom : DEFAULT_ZOOM,
        zoomControl: true,
        // Page scrolling stays page scrolling until the visitor clicks into the map.
        scrollWheelZoom: false,
        zoomSnap: 0.5,
      })
      L.tileLayer(tiles.url, { attribution: tiles.attribution, maxZoom: tiles.maxZoom }).addTo(map)
      overlayLayerRef.current = L.layerGroup().addTo(map)
      mapInstanceRef.current = map
      clusterReadyRef.current = loadMarkerCluster()

      map.on('click', () => {
        map.scrollWheelZoom.enable()
        map.closePopup()
      })
      map.on('dragstart', () => {
        userAdjustedViewportRef.current = true
        pendingViewportSyncRef.current = true
      })
      map.on('zoomstart', () => {
        if (suppressViewportSyncRef.current) return
        userAdjustedViewportRef.current = true
        pendingViewportSyncRef.current = true
      })
      map.on('moveend', () => {
        if (suppressViewportSyncRef.current) {
          suppressViewportSyncRef.current = false
          pendingViewportSyncRef.current = false
          return
        }
        if (!pendingViewportSyncRef.current || !onViewportBoundsChangeRef.current) return
        const bounds = map.getBounds()
        pendingViewportSyncRef.current = false
        onViewportBoundsChangeRef.current(
          normalizeViewportBounds({
            north: bounds.getNorth(),
            south: bounds.getSouth(),
            east: bounds.getEast(),
            west: bounds.getWest(),
          })
        )
      })
      const handleEscKey = (event: KeyboardEvent) => {
        if (event.key === 'Escape') map.closePopup()
      }
      document.addEventListener('keydown', handleEscKey)
      setIsLoading(false)
      return () => {
        document.removeEventListener('keydown', handleEscKey)
        map.remove()
        mapInstanceRef.current = null
        overlayLayerRef.current = null
      }
    } catch (err) {
      console.error('[ResourceMap] Error initializing the map:', err)
      setError('Failed to load map. Please check your internet connection and try again.')
      setIsLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []) // Initialize once; later changes are handled by the effects below.

  // Re-center when the user location changes (not on place-scoped pages).
  useEffect(() => {
    const map = mapInstanceRef.current
    if (!map || !shouldPanToUserLocation({ hasUserLocation: validUserLocation, fitToResources }))
      return
    map.panTo([userLatitude!, userLongitude!])
  }, [userLatitude, userLongitude, validUserLocation, fitToResources])

  // Restore an explicit sharable viewport.
  useEffect(() => {
    const map = mapInstanceRef.current
    if (!map || !hasViewportBounds) return
    suppressViewportSyncRef.current = true
    map.fitBounds(
      [
        [viewportSouth!, viewportWest!],
        [viewportNorth!, viewportEast!],
      ],
      { padding: FIT_PADDING }
    )
  }, [hasViewportBounds, viewportNorth, viewportSouth, viewportEast, viewportWest])

  // Draw resources.
  useEffect(() => {
    const map = mapInstanceRef.current
    const layer = overlayLayerRef.current
    if (!map || !layer || isLoading || resources.length === 0) return

    const framingScope = [
      userLatitude ?? '',
      userLongitude ?? '',
      viewportNorth ?? '',
      viewportSouth ?? '',
      viewportEast ?? '',
      viewportWest ?? '',
      fitToResources ? 'fit' : 'center',
    ].join('|')
    if (
      lastFramingResourcesRef.current !== resources ||
      lastFramingScopeRef.current !== framingScope
    ) {
      userAdjustedViewportRef.current = false
      lastFramingResourcesRef.current = resources
      lastFramingScopeRef.current = framingScope
    }

    let cancelled = false
    layer.clearLayers()
    overlayActionsRef.current = new Map()
    clusterGroupRef.current = null

    void (async () => {
      const needsCounties = resources.some(
        (resource) =>
          (resource.serviceArea?.type || resource.service_area?.type || '').toLowerCase() ===
          'county'
      )
      const countyFeatures = needsCounties ? await loadCountyFeatureIndex().catch(() => null) : null
      const clusterAvailable = (await clusterReadyRef.current) ?? false
      if (cancelled) return

      const bounds = L.latLngBounds([])
      const exactMarkers: L.Marker[] = []
      const actions = new Map<string, OverlayAction>()

      for (const resource of resources) {
        if (
          typeof resource.latitude !== 'number' ||
          typeof resource.longitude !== 'number' ||
          Number.isNaN(resource.latitude) ||
          Number.isNaN(resource.longitude)
        )
          continue
        if (isWideAreaResource(resource)) continue
        const position: L.LatLngTuple = [resource.latitude, resource.longitude]
        const approximateLocation = getApproximateLocationPresentation(resource)
        let distance: number | null = null
        if (validUserLocation) {
          distance = calculateDistance(
            { latitude: resource.latitude, longitude: resource.longitude },
            { latitude: userLatitude!, longitude: userLongitude! }
          )
          if (!Number.isFinite(distance)) distance = null
        }
        const content = () =>
          buildInfoContent(resource, distance, approximateLocation?.label || null)
        const notifyClick = () => onResourceClickRef.current?.(resource.id)

        if (approximateLocation) {
          const serviceArea = getResourceServiceArea(resource)
          const countyNames = serviceArea?.values?.length
            ? serviceArea.values
            : resource.county
              ? [resource.county]
              : []
          const features =
            (serviceArea?.type || '').toLowerCase() === 'county' && countyFeatures
              ? (countyNames
                  .map((name) => countyFeatures.get(normalizeCountyKey(resource.state, name)))
                  .filter(Boolean) as CountyFeature[])
              : []
          const shape =
            features.length > 0
              ? L.geoJSON(
                  features.map((feature) => ({
                    type: 'Feature' as const,
                    properties: {},
                    geometry: feature.geometry as GeoJSON.Geometry,
                  })),
                  { style: AREA_STYLE }
                )
              : L.circle(position, { ...AREA_STYLE, radius: approximateLocation.radiusMeters })
          const showInfo = () => {
            L.popup(popupOptions(map)).setLatLng(position).setContent(content()).openOn(map)
          }
          shape.on('click', () => {
            showInfo()
            notifyClick()
          })
          shape.addTo(layer)
          bounds.extend(shape.getBounds())
          actions.set(resource.id, { position, showInfo })
          continue
        }

        const marker = L.marker(position, {
          icon: categoryIcon(
            resource.primary_category,
            selectedResourceIdRef.current === resource.id
          ),
          title: resource.name,
          alt: resource.name,
          riseOnHover: true,
        })
        marker.bindPopup(() => content(), popupOptions(map))
        marker.on('click', notifyClick)
        exactMarkers.push(marker)
        bounds.extend(position)
        actions.set(resource.id, {
          position,
          showInfo: () => {
            marker.openPopup()
          },
          marker,
          category: resource.primary_category,
        })
      }

      if (cancelled) return
      if (exactMarkers.length >= 10 && clusterAvailable) {
        const group = (
          L as unknown as { markerClusterGroup: (options?: object) => ClusterGroup }
        ).markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 50 })
        group.addLayers(exactMarkers)
        group.addTo(layer)
        clusterGroupRef.current = group
      } else {
        exactMarkers.forEach((marker) => marker.addTo(layer))
      }
      overlayActionsRef.current = actions
      highlightedIdRef.current = selectedResourceIdRef.current
      const focusPending = pendingFocusRef.current !== null && actions.has(pendingFocusRef.current)

      if (
        bounds.isValid() &&
        !userAdjustedViewportRef.current &&
        shouldAutoFitBounds({
          hasUserLocation: validUserLocation,
          hasViewportBounds,
          fitToResources,
        })
      ) {
        suppressViewportSyncRef.current = true
        // Settle the frame at once when a "show on map" request is waiting to pan from it.
        map.fitBounds(bounds, {
          padding: FIT_PADDING,
          maxZoom: MAX_FIT_ZOOM,
          animate: !focusPending,
        })
      }
      // A request for a resource with no pin or area here cannot be shown; drop it.
      if (focusPending) showPendingFocus()
      else pendingFocusRef.current = null
    })()

    return () => {
      cancelled = true
      layer.clearLayers()
    }
  }, [
    resources,
    userLatitude,
    userLongitude,
    validUserLocation,
    hasViewportBounds,
    viewportNorth,
    viewportSouth,
    viewportEast,
    viewportWest,
    isLoading,
    fitToResources,
  ])

  // Highlight the selected pin in place. Redrawing every pin here used to wipe the
  // pin positions just before the map tried to pan to the selection.
  useEffect(() => {
    selectedResourceIdRef.current = selectedResourceId ?? null
    const previous = highlightedIdRef.current
    if (previous === (selectedResourceId ?? null)) return
    for (const id of [previous, selectedResourceId]) {
      const action = id ? overlayActionsRef.current.get(id) : undefined
      if (action?.marker && action.category)
        action.marker.setIcon(categoryIcon(action.category, id === selectedResourceId))
    }
    highlightedIdRef.current = selectedResourceId ?? null
  }, [selectedResourceId])

  // The visitor's location (blue dot).
  useEffect(() => {
    const map = mapInstanceRef.current
    userMarkerRef.current?.remove()
    userMarkerRef.current = null
    if (!map || !validUserLocation) return
    userMarkerRef.current = L.circleMarker([userLatitude!, userLongitude!], {
      radius: 9,
      color: '#ffffff',
      weight: 3,
      fillColor: '#4285F4',
      fillOpacity: 1,
      interactive: false,
    })
      .bindTooltip('Your location')
      .addTo(map)
  }, [userLatitude, userLongitude, validUserLocation, isLoading])

  // Search radius around the visitor's location.
  useEffect(() => {
    const map = mapInstanceRef.current
    radiusCircleRef.current?.remove()
    radiusCircleRef.current = null
    if (!map || !validUserLocation || !radiusMiles) return
    radiusCircleRef.current = L.circle([userLatitude!, userLongitude!], {
      radius: radiusMiles * 1609.34,
      color: '#1976d2',
      opacity: 0.8,
      weight: 2,
      fillColor: '#1976d2',
      fillOpacity: 0.15,
      interactive: false,
    }).addTo(map)
  }, [userLatitude, userLongitude, validUserLocation, radiusMiles, isLoading])

  // Show a resource the list asked for (Map button), now or once its pin is drawn.
  const focusResourceId = focusRequest?.resourceId ?? null
  const focusRequestId = focusRequest?.requestId ?? null
  useEffect(() => {
    if (!focusResourceId) return
    pendingFocusRef.current = focusResourceId
    showPendingFocus()
  }, [focusResourceId, focusRequestId])

  // Zoom to the chosen search radius.
  useEffect(() => {
    const map = mapInstanceRef.current
    if (!map || !validUserLocation || radiusZoom === null) return
    if (map.getZoom() !== radiusZoom) {
      suppressViewportSyncRef.current = true
      map.setZoom(radiusZoom)
    }
  }, [radiusMiles, radiusZoom, userLatitude, userLongitude, validUserLocation])

  return (
    <Box sx={{ position: 'relative', height, width: '100%' }}>
      <Box
        ref={mapRef}
        data-map-engine="leaflet"
        sx={{
          height: '100%',
          width: '100%',
          borderRadius: 1,
          overflow: 'hidden',
          '& .reentry-map-marker': { background: 'none', border: 'none' },
        }}
      />

      {isLoading && !error && (
        <Box
          sx={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            bgcolor: 'grey.100',
            borderRadius: 1,
            zIndex: 500,
          }}
        >
          <Box sx={{ textAlign: 'center' }}>
            <CircularProgress size={40} />
            <Typography variant="body2" sx={{ mt: 2, color: 'text.secondary' }}>
              Loading map...
            </Typography>
          </Box>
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
            borderRadius: 1,
            p: 3,
            zIndex: 500,
          }}
        >
          <Box sx={{ maxWidth: 400, textAlign: 'center' }}>
            <Alert severity="error" sx={{ mb: 2 }}>
              <Typography variant="body1" gutterBottom>
                {error}
              </Typography>
            </Alert>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              You can still browse resources in list view.
            </Typography>
            <Button
              variant="outlined"
              startIcon={<ListAlt />}
              onClick={() => window.location.reload()}
            >
              Try Again
            </Button>
          </Box>
        </Box>
      )}

      {!isLoading && !error && resources.length === 0 && (
        <Box
          sx={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            bgcolor: 'grey.100',
            borderRadius: 1,
            zIndex: 500,
          }}
        >
          <Box sx={{ textAlign: 'center' }}>
            <MapOutlined sx={{ fontSize: 48, color: 'text.secondary', mb: 1 }} />
            <Typography variant="body1" color="text.secondary">
              No resources to display on map
            </Typography>
          </Box>
        </Box>
      )}
    </Box>
  )
}

export default LeafletResourceMap

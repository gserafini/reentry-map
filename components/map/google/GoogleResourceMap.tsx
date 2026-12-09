'use client'

import { useEffect, useRef, useState } from 'react'
import { Box, Typography, CircularProgress, Button, Alert } from '@mui/material'
import { MapOutlined, ListAlt } from '@mui/icons-material'
import { MarkerClusterer } from '@googlemaps/markerclusterer'
import { initializeGoogleMaps } from '@/lib/google-maps'
import { calculateDistance } from '@/lib/utils/distance'
import { createCategoryMarkerElement } from '@/lib/utils/map-marker-icon'
import type { ResourceCategory } from '@/lib/types/database'
import { normalizeViewportBounds } from '@/lib/utils/map-viewport'
import { shouldAutoFitBounds, shouldPanToUserLocation } from '@/lib/utils/map-framing'
import {
  getApproximateLocationPresentation,
  getResourceServiceArea,
} from '@/lib/utils/resource-location'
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
  type ResourceMapResource,
} from '../resource-map-shared'

interface OverlayAction {
  position: { lat: number; lng: number }
  /** Opens the info window without reporting a click (the list asked to show it). */
  showInfo: () => void
  /** Exact pins only; service areas have none. */
  marker?: google.maps.marker.AdvancedMarkerElement
  category?: string
}

function geoJsonToPolygonPaths(geometry: CountyFeature['geometry']): google.maps.LatLngLiteral[][] {
  if (geometry.type === 'Polygon') {
    return geometry.coordinates.map((ring) =>
      (ring as number[][]).map(([lng, lat]) => ({ lat, lng }))
    )
  }

  if (geometry.type === 'MultiPolygon') {
    return geometry.coordinates.flatMap((polygon) =>
      (polygon as number[][][]).map((ring) => ring.map(([lng, lat]) => ({ lat, lng })))
    )
  }

  return []
}

function extendBoundsForCircle(
  bounds: google.maps.LatLngBounds,
  center: { lat: number; lng: number },
  radiusMeters: number
) {
  const latDelta = radiusMeters / 111320
  const lngDelta = radiusMeters / (111320 * Math.max(Math.cos((center.lat * Math.PI) / 180), 0.1))

  bounds.extend({ lat: center.lat + latDelta, lng: center.lng + lngDelta })
  bounds.extend({ lat: center.lat - latDelta, lng: center.lng - lngDelta })
}

function extendBoundsForGeometry(
  bounds: google.maps.LatLngBounds,
  geometry: CountyFeature['geometry']
) {
  const walk = (value: unknown) => {
    if (!Array.isArray(value)) return
    if (value.length === 2 && typeof value[0] === 'number' && typeof value[1] === 'number') {
      bounds.extend({ lat: value[1], lng: value[0] })
      return
    }
    value.forEach(walk)
  }

  walk(geometry.coordinates)
}

/**
 * Google Maps engine for ResourceMap (MAP_PROVIDER=google).
 * Displays resources on an interactive Google Map with markers, clustering, and info windows
 */
export function GoogleResourceMap({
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
  const mapRef = useRef<HTMLDivElement>(null)
  const mapInstanceRef = useRef<google.maps.Map | null>(null)
  const markersRef = useRef<google.maps.marker.AdvancedMarkerElement[]>([])
  const approximateCirclesRef = useRef<google.maps.Circle[]>([])
  const approximatePolygonsRef = useRef<google.maps.Polygon[]>([])
  const overlayActionsRef = useRef<Map<string, OverlayAction>>(new Map())
  const infoWindowRef = useRef<google.maps.InfoWindow | null>(null)
  const clustererRef = useRef<MarkerClusterer | null>(null)
  const userLocationMarkerRef = useRef<google.maps.marker.AdvancedMarkerElement | null>(null)
  const radiusCircleRef = useRef<google.maps.Circle | null>(null)
  const pendingViewportSyncRef = useRef(false)
  const suppressViewportSyncRef = useRef(false)
  const userAdjustedViewportRef = useRef(false)
  const onResourceClickRef = useRef(onResourceClick)
  const onViewportBoundsChangeRef = useRef(onViewportBoundsChange)
  const lastFramingResourcesRef = useRef<ResourceMapResource[] | null>(null)
  const lastFramingScopeRef = useRef<string | null>(null)
  const selectedResourceIdRef = useRef<string | null>(selectedResourceId ?? null)
  const highlightedIdRef = useRef<string | null>(null)
  const pendingFocusRef = useRef<string | null>(null)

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

  // Type for map instance with cleanup function
  interface MapWithCleanup extends google.maps.Map {
    __cleanup?: () => void
  }
  const [isMounted, setIsMounted] = useState(false)

  // Wait for client-side hydration to complete
  useEffect(() => {
    setIsMounted(true)
  }, [])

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
    action.showInfo()
    map.panTo(action.position)
  }

  useEffect(() => {
    onViewportBoundsChangeRef.current = onViewportBoundsChange
  }, [onViewportBoundsChange])

  // Initialize map
  useEffect(() => {
    if (!isMounted) return // Wait for client-side hydration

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

        // Determine map center
        const center = validUserLocation
          ? { lat: userLatitude!, lng: userLongitude! }
          : DEFAULT_CENTER

        // Create map instance with Map ID for Advanced Markers
        const map = new google.maps.Map(mapRef.current, {
          center,
          zoom: validUserLocation && radiusZoom !== null ? radiusZoom : DEFAULT_ZOOM,
          mapId: 'e3b80f3f5c95c2958f1264e8', // Map ID for Advanced Markers
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: true,
          zoomControl: true,
        })

        mapInstanceRef.current = map

        // Create info window (reused for all markers)
        infoWindowRef.current = new google.maps.InfoWindow()

        // Add ESC key listener to close info window
        const handleEscKey = (e: KeyboardEvent) => {
          if (e.key === 'Escape' && infoWindowRef.current) {
            infoWindowRef.current.close()
          }
        }
        document.addEventListener('keydown', handleEscKey)

        // Add map click listener to close info window when clicking outside
        const mapClickListener = map.addListener('click', () => {
          if (infoWindowRef.current) {
            infoWindowRef.current.close()
          }
        })

        const dragStartListener = map.addListener('dragstart', () => {
          userAdjustedViewportRef.current = true
          pendingViewportSyncRef.current = true
        })

        const zoomChangedListener = map.addListener('zoom_changed', () => {
          if (suppressViewportSyncRef.current) return
          userAdjustedViewportRef.current = true
          pendingViewportSyncRef.current = true
        })

        const idleListener = map.addListener('idle', () => {
          if (suppressViewportSyncRef.current) {
            suppressViewportSyncRef.current = false
            pendingViewportSyncRef.current = false
            return
          }

          if (!pendingViewportSyncRef.current || !onViewportBoundsChangeRef.current) return

          const bounds = map.getBounds()
          if (!bounds) return

          const northEast = bounds.getNorthEast()
          const southWest = bounds.getSouthWest()

          pendingViewportSyncRef.current = false
          onViewportBoundsChangeRef.current(
            normalizeViewportBounds({
              north: northEast.lat(),
              south: southWest.lat(),
              east: northEast.lng(),
              west: southWest.lng(),
            })
          )
        })

        // Store cleanup functions
        const cleanup = () => {
          document.removeEventListener('keydown', handleEscKey)
          if (mapClickListener) {
            google.maps.event.removeListener(mapClickListener)
          }
          if (dragStartListener) {
            google.maps.event.removeListener(dragStartListener)
          }
          if (zoomChangedListener) {
            google.maps.event.removeListener(zoomChangedListener)
          }
          if (idleListener) {
            google.maps.event.removeListener(idleListener)
          }
        }

        // Store cleanup for later
        ;(mapInstanceRef.current as MapWithCleanup).__cleanup = cleanup

        setIsLoading(false)
      } catch (err) {
        console.error('[ResourceMap] Error initializing Google Maps:', err)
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
      // Call stored cleanup function for event listeners
      const cleanup = (mapInstanceRef.current as MapWithCleanup)?.__cleanup
      if (cleanup) {
        cleanup()
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMounted]) // Only initialize once on mount - prop callbacks are read through refs

  // Re-center map when userLocation changes (separate effect for efficiency).
  // Skipped on place-scoped pages (fitToResources) so the city stays framed.
  useEffect(() => {
    if (
      !mapInstanceRef.current ||
      !shouldPanToUserLocation({
        hasUserLocation: validUserLocation,
        fitToResources,
      })
    )
      return

    const newCenter = { lat: userLatitude!, lng: userLongitude! }

    // Smooth pan to new location with animation
    mapInstanceRef.current.panTo(newCenter)
  }, [userLatitude, userLongitude, validUserLocation, fitToResources])

  // Restore an explicit sharable viewport when present
  useEffect(() => {
    if (!mapInstanceRef.current || !hasViewportBounds) return

    suppressViewportSyncRef.current = true
    mapInstanceRef.current.fitBounds(
      {
        north: viewportNorth!,
        south: viewportSouth!,
        east: viewportEast!,
        west: viewportWest!,
      },
      {
        top: 50,
        right: 50,
        bottom: 50,
        left: 50,
      }
    )
  }, [hasViewportBounds, viewportNorth, viewportSouth, viewportEast, viewportWest])

  // Create markers when resources or map changes
  useEffect(() => {
    if (!mapInstanceRef.current || isLoading || resources.length === 0) {
      return
    }

    const framingScope = [
      userLatitude ?? '',
      userLongitude ?? '',
      viewportNorth ?? '',
      viewportSouth ?? '',
      viewportEast ?? '',
      viewportWest ?? '',
      fitToResources ? 'fit' : 'center',
    ].join('|')
    const framingDataChanged =
      lastFramingResourcesRef.current !== resources || lastFramingScopeRef.current !== framingScope

    if (framingDataChanged) {
      userAdjustedViewportRef.current = false
      lastFramingResourcesRef.current = resources
      lastFramingScopeRef.current = framingScope
    }

    let cancelled = false

    const clearOverlays = () => {
      markersRef.current.forEach((marker) => {
        marker.map = null
      })
      markersRef.current = []

      approximateCirclesRef.current.forEach((circle) => {
        circle.setMap(null)
      })
      approximateCirclesRef.current = []

      approximatePolygonsRef.current.forEach((polygon) => {
        polygon.setMap(null)
      })
      approximatePolygonsRef.current = []

      overlayActionsRef.current = new Map()

      if (clustererRef.current) {
        clustererRef.current.clearMarkers()
      }
    }

    clearOverlays()

    void (async () => {
      const map = mapInstanceRef.current
      if (!map) return

      const exactMarkers: google.maps.marker.AdvancedMarkerElement[] = []
      const approximateCircles: google.maps.Circle[] = []
      const approximatePolygons: google.maps.Polygon[] = []
      const overlayActions = new Map<string, OverlayAction>()
      const bounds = new google.maps.LatLngBounds()
      const needsCountyFeatures = resources.some((resource) => {
        const serviceAreaType = (
          resource.serviceArea?.type ||
          resource.service_area?.type ||
          ''
        ).toLowerCase()
        return serviceAreaType === 'county'
      })
      const countyFeatures = needsCountyFeatures ? await loadCountyFeatureIndex() : null

      if (cancelled) return

      const openInfoWindow = (
        position: { lat: number; lng: number },
        content: HTMLElement,
        anchor?: google.maps.marker.AdvancedMarkerElement
      ) => {
        if (!infoWindowRef.current) return
        infoWindowRef.current.setContent(content)
        if (anchor) {
          infoWindowRef.current.open({ map, anchor })
        } else {
          infoWindowRef.current.setPosition(position)
          infoWindowRef.current.open({ map })
        }
      }

      resources.forEach((resource) => {
        if (
          resource.latitude == null ||
          resource.longitude == null ||
          typeof resource.latitude !== 'number' ||
          typeof resource.longitude !== 'number' ||
          typeof resource.longitude !== 'number' ||
          isNaN(resource.latitude) ||
          isNaN(resource.longitude)
        ) {
          return
        }

        if (isWideAreaResource(resource)) return
        const position = {
          lat: resource.latitude,
          lng: resource.longitude,
        }
        const approximateLocation = getApproximateLocationPresentation(resource)
        let distance: number | null = null
        if (validUserLocation) {
          distance = calculateDistance(
            { latitude: resource.latitude, longitude: resource.longitude },
            { latitude: userLatitude!, longitude: userLongitude! }
          )
          if (!Number.isFinite(distance)) distance = null
        }

        const showResourceInfo = (anchor?: google.maps.marker.AdvancedMarkerElement) =>
          openInfoWindow(
            position,
            buildInfoContent(resource, distance, approximateLocation?.label || null),
            // A clustered pin is off the map; open at its position instead.
            anchor?.map ? anchor : undefined
          )
        const openResourceInfo = (anchor?: google.maps.marker.AdvancedMarkerElement) => {
          showResourceInfo(anchor)
          if (onResourceClickRef.current) {
            onResourceClickRef.current(resource.id)
          }
        }

        if (approximateLocation) {
          const normalizedServiceArea = getResourceServiceArea(resource)
          const countyNames = normalizedServiceArea?.values?.length
            ? normalizedServiceArea.values
            : resource.county
              ? [resource.county]
              : []
          const serviceAreaType = (normalizedServiceArea?.type || '').toLowerCase()

          if (serviceAreaType === 'county' && countyFeatures && countyNames.length > 0) {
            const matchingFeatures = countyNames
              .map((countyName) =>
                countyFeatures.get(normalizeCountyKey(resource.state, countyName))
              )
              .filter(Boolean) as CountyFeature[]

            if (matchingFeatures.length > 0) {
              matchingFeatures.forEach((countyFeature) => {
                const polygon = new google.maps.Polygon({
                  map,
                  paths: geoJsonToPolygonPaths(countyFeature.geometry),
                  strokeColor: '#1976d2',
                  strokeOpacity: 0.9,
                  strokeWeight: 2,
                  fillColor: '#64b5f6',
                  fillOpacity: 0.18,
                  clickable: true,
                })

                polygon.addListener('click', () => openResourceInfo())
                approximatePolygons.push(polygon)
                extendBoundsForGeometry(bounds, countyFeature.geometry)
              })

              overlayActions.set(resource.id, {
                position,
                showInfo: () => showResourceInfo(),
              })
              return
            }
          }

          const circle = new google.maps.Circle({
            map,
            center: position,
            radius: approximateLocation.radiusMeters,
            strokeColor: '#1976d2',
            strokeOpacity: 0.8,
            strokeWeight: 2,
            fillColor: '#64b5f6',
            fillOpacity: 0.18,
            clickable: true,
          })

          circle.addListener('click', () => openResourceInfo())
          approximateCircles.push(circle)
          overlayActions.set(resource.id, {
            position,
            showInfo: () => showResourceInfo(),
          })
          extendBoundsForCircle(bounds, position, approximateLocation.radiusMeters)
          return
        }

        const markerElement = createCategoryMarkerElement(
          resource.primary_category as ResourceCategory,
          {
            size: 40,
            selected: selectedResourceIdRef.current === resource.id,
          }
        )

        const marker = new google.maps.marker.AdvancedMarkerElement({
          map,
          position,
          title: resource.name,
          content: markerElement,
        })

        marker.addListener('click', () => openResourceInfo(marker))
        exactMarkers.push(marker)
        overlayActions.set(resource.id, {
          position,
          showInfo: () => showResourceInfo(marker),
          marker,
          category: resource.primary_category,
        })
        bounds.extend(position)
      })

      if (cancelled) {
        exactMarkers.forEach((marker) => {
          marker.map = null
        })
        approximateCircles.forEach((circle) => {
          circle.setMap(null)
        })
        approximatePolygons.forEach((polygon) => {
          polygon.setMap(null)
        })
        return
      }

      markersRef.current = exactMarkers
      approximateCirclesRef.current = approximateCircles
      approximatePolygonsRef.current = approximatePolygons
      overlayActionsRef.current = overlayActions
      highlightedIdRef.current = selectedResourceIdRef.current

      if (exactMarkers.length >= 10) {
        clustererRef.current = new MarkerClusterer({
          map,
          markers: exactMarkers,
        })
      }

      const renderableCount =
        exactMarkers.length + approximateCircles.length + approximatePolygons.length

      if (
        renderableCount > 0 &&
        !userAdjustedViewportRef.current &&
        shouldAutoFitBounds({
          hasUserLocation: validUserLocation,
          hasViewportBounds,
          fitToResources,
        })
      ) {
        suppressViewportSyncRef.current = true
        map.fitBounds(bounds, {
          top: 50,
          right: 50,
          bottom: 50,
          left: 50,
        })

        google.maps.event.addListenerOnce(map, 'bounds_changed', () => {
          const zoom = map.getZoom()
          if (zoom && zoom > 15) {
            suppressViewportSyncRef.current = true
            map.setZoom(15)
          }
        })
      }

      // A request for a resource with no pin or area here cannot be shown; drop it.
      if (pendingFocusRef.current && overlayActions.has(pendingFocusRef.current)) {
        showPendingFocus()
      } else {
        pendingFocusRef.current = null
      }
    })()

    return () => {
      cancelled = true
      clearOverlays()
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
        action.marker.content = createCategoryMarkerElement(action.category as ResourceCategory, {
          size: 40,
          selected: id === selectedResourceId,
        })
    }
    highlightedIdRef.current = selectedResourceId ?? null
  }, [selectedResourceId])

  // Create user location marker (blue dot)
  useEffect(() => {
    if (!mapInstanceRef.current || !validUserLocation) {
      // Remove marker if no location
      if (userLocationMarkerRef.current) {
        userLocationMarkerRef.current.map = null
        userLocationMarkerRef.current = null
      }
      return
    }

    const map = mapInstanceRef.current

    // Create blue circle marker for user location
    const userMarkerElement = document.createElement('div')
    userMarkerElement.innerHTML = `
      <div style="
        width: 20px;
        height: 20px;
        background-color: #4285F4;
        border: 3px solid white;
        border-radius: 50%;
        box-shadow: 0 2px 6px rgba(0,0,0,0.3);
      "></div>
    `

    // Remove existing marker if any
    if (userLocationMarkerRef.current) {
      userLocationMarkerRef.current.map = null
    }

    // Create new marker
    userLocationMarkerRef.current = new google.maps.marker.AdvancedMarkerElement({
      map,
      position: { lat: userLatitude!, lng: userLongitude! },
      content: userMarkerElement,
      title: 'Your Location',
      zIndex: 1000, // Always on top of resource markers
    })
  }, [userLatitude, userLongitude, validUserLocation, isLoading])

  // Draw radius circle around user location
  useEffect(() => {
    if (!mapInstanceRef.current || !validUserLocation || !radiusMiles) {
      // Remove circle if no location or radius
      if (radiusCircleRef.current) {
        radiusCircleRef.current.setMap(null)
        radiusCircleRef.current = null
      }
      return
    }

    const map = mapInstanceRef.current

    // Convert miles to meters (1 mile = 1609.34 meters)
    const radiusMeters = radiusMiles * 1609.34

    // Remove existing circle if any
    if (radiusCircleRef.current) {
      radiusCircleRef.current.setMap(null)
    }

    // Create new circle
    radiusCircleRef.current = new google.maps.Circle({
      map,
      center: { lat: userLatitude!, lng: userLongitude! },
      radius: radiusMeters,
      strokeColor: '#1976d2',
      strokeOpacity: 0.8,
      strokeWeight: 2,
      fillColor: '#1976d2',
      fillOpacity: 0.15,
      clickable: false,
    })
  }, [userLatitude, userLongitude, validUserLocation, radiusMiles, isLoading])

  // Show a resource the list asked for (Map button), now or once its pin is drawn.
  const focusResourceId = focusRequest?.resourceId ?? null
  const focusRequestId = focusRequest?.requestId ?? null
  useEffect(() => {
    if (!focusResourceId) return
    pendingFocusRef.current = focusResourceId
    showPendingFocus()
  }, [focusResourceId, focusRequestId])

  // Adjust zoom based on radius changes (smooth zoom)
  useEffect(() => {
    if (!mapInstanceRef.current || !validUserLocation || radiusZoom === null) return

    const map = mapInstanceRef.current

    // Smoothly animate to the new zoom level
    const currentZoom = map.getZoom() || DEFAULT_ZOOM
    if (currentZoom !== radiusZoom) {
      suppressViewportSyncRef.current = true
      map.setZoom(radiusZoom)
    }
  }, [radiusMiles, radiusZoom, userLatitude, userLongitude, validUserLocation])

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      // Clean up markers
      markersRef.current.forEach((marker) => {
        marker.map = null
      })

      // Clean up clusterer
      if (clustererRef.current) {
        clustererRef.current.clearMarkers()
      }

      // Clean up info window
      if (infoWindowRef.current) {
        infoWindowRef.current.close()
      }

      // Clean up radius circle
      if (radiusCircleRef.current) {
        radiusCircleRef.current.setMap(null)
      }
      approximateCirclesRef.current.forEach((circle) => {
        circle.setMap(null)
      })
      approximatePolygonsRef.current.forEach((polygon) => {
        polygon.setMap(null)
      })
    }
  }, [])

  // Map container - always rendered so ref is available
  return (
    <Box sx={{ position: 'relative', height, width: '100%' }}>
      {/* Map div - always rendered */}
      <Box
        ref={mapRef}
        sx={{
          height: '100%',
          width: '100%',
          borderRadius: 1,
          overflow: 'hidden',
          '& .gm-style-iw-chr': {
            display: 'none', // Hide close button
          },
        }}
      />

      {/* Loading overlay */}
      {isLoading && !error && (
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
            bgcolor: 'grey.100',
            borderRadius: 1,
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
            borderRadius: 1,
            p: 3,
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

      {/* Empty state overlay */}
      {!isLoading && !error && resources.length === 0 && (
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
            bgcolor: 'grey.100',
            borderRadius: 1,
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

'use client'

import { useState, useRef, useEffect, useCallback, useMemo } from 'react'
import { TextField, MenuItem, ListItemIcon, ListItemText, CircularProgress } from '@mui/material'
import { MyLocation as MyLocationIcon, Place as PlaceIcon } from '@mui/icons-material'
import { useRouter, useSearchParams, usePathname } from 'next/navigation'
import { getPathLocation, resolveSearchLocation } from '@/lib/utils/search-location'
import { useMapProvider } from '@/components/map/MapProviderContext'
import { getPlaceSearchClient, type PlaceSuggestion } from '@/lib/places/client'
import { isValidCoordinates } from '@/lib/hooks/useLocation'
import { useUserLocation } from '@/lib/context/LocationContext'
import { parseStateLocationName, resolveVisibleLocationName } from '@/lib/utils/location-scope'
interface LocationInputProps {
  fullWidth?: boolean
  size?: 'small' | 'medium'
  onValidityChange?: (valid: boolean) => void
}

/**
 * LocationInput with "Current Location" option and place autocomplete.
 * Dropdown location picker for header search. Suggestions, coordinates and reverse lookups
 * come from the configured place-search provider (free Census data by default, Google
 * Places only when PLACE_SEARCH_PROVIDER=google); see lib/places/client.ts.
 */
export function LocationInput({
  fullWidth = false,
  size = 'medium',
  onValidityChange,
}: LocationInputProps) {
  const { displayName, requestLocation, setManualLocation, loading, coordinates, source, error } =
    useUserLocation()
  const router = useRouter()
  const searchParams = useSearchParams()
  const pathname = usePathname()
  const locationScope = resolveSearchLocation(searchParams, pathname)
  const urlLocationName = locationScope.label === 'Nationwide' ? null : locationScope.label
  const useHomeDefault = pathname === '/'

  const { placeSearch } = useMapProvider()
  const client = useMemo(() => getPlaceSearchClient(placeSearch), [placeSearch])

  const geolocationRequested = useRef(false)
  const [locationError, setLocationError] = useState('')
  const [inputValue, setInputValue] = useState('')
  const [hoverText, setHoverText] = useState('')
  const [clientReady, setClientReady] = useState(!client.preload)
  const [predictions, setPredictions] = useState<PlaceSuggestion[]>([])
  const suggestSeq = useRef(0)
  const suggestTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [showDropdown, setShowDropdown] = useState(false)
  const [isReverseGeocoding, setIsReverseGeocoding] = useState(false)
  const [selectedIndex, setSelectedIndex] = useState(-1)
  const inputRef = useRef<HTMLInputElement>(null)

  // Helper function to update URL with location parameters
  const updateURLWithLocation = useCallback(
    (lat: number, lng: number, locationName: string, distance?: number) => {
      const params = new URLSearchParams(searchParams.toString())
      params.set('locationName', locationName)
      for (const key of ['north', 'south', 'east', 'west', 'page', 'city', 'state'])
        params.delete(key)
      if (params.get('sort') === 'distance-asc') params.delete('sort')

      const stateLocation = parseStateLocationName(locationName)

      if (stateLocation) {
        params.delete('lat')
        params.delete('lng')
        params.delete('distance')
      } else {
        params.set('lat', lat.toString())
        params.set('lng', lng.toString())
        if (distance) {
          params.set('distance', distance.toString())
        } else if (!params.has('distance')) {
          // Set default distance if not present
          params.set('distance', '25')
        }
      }
      const routeCategory = pathname.match(/\/category\/([^/]+)/)?.[1]
      if (routeCategory) params.set('categories', routeCategory)
      router.push(`${getPathLocation(pathname) ? '/search' : ''}?${params.toString()}`, {
        scroll: false,
      })
    },
    [router, searchParams, pathname]
  )

  // Warm up the provider. Only Google needs it (singleton script load, safe from many
  // instances); the census client has no preload, so nothing external is ever loaded.
  useEffect(() => {
    if (!client.preload) {
      setClientReady(true)
      return
    }
    let cancelled = false
    setClientReady(false)
    client
      .preload()
      .then(() => {
        if (!cancelled) setClientReady(true)
      })
      .catch((err) => {
        console.error('Error loading Google Maps:', err)
      })
    return () => {
      cancelled = true
    }
  }, [client])

  useEffect(
    () => () => {
      if (suggestTimer.current) clearTimeout(suggestTimer.current)
    },
    []
  )

  // Update input value when displayName changes
  useEffect(() => {
    const nextVisibleLocation = resolveVisibleLocationName(
      urlLocationName,
      useHomeDefault ? displayName : null
    )
    setInputValue(nextVisibleLocation || '')
    onValidityChange?.(true)
  }, [displayName, urlLocationName, useHomeDefault, onValidityChange])

  useEffect(() => {
    if (!error || !geolocationRequested.current) return
    geolocationRequested.current = false
    setLocationError('Location unavailable. Enter a city, state, or ZIP.')
    setInputValue(urlLocationName || '')
    onValidityChange?.(true)
  }, [error, urlLocationName, onValidityChange])

  // Reverse geocode when we get geolocation coordinates
  useEffect(() => {
    if (
      !geolocationRequested.current ||
      loading ||
      !coordinates ||
      source !== 'geolocation' ||
      !clientReady ||
      isReverseGeocoding
    ) {
      return
    }

    const reverseGeocode = async () => {
      geolocationRequested.current = false
      setIsReverseGeocoding(true)
      setInputValue('Getting location...')
      let formattedLocation = 'Current Location'

      try {
        // "City, State" for the fix, or null when no name is known
        formattedLocation =
          (await client.reverse(coordinates.latitude, coordinates.longitude)) || formattedLocation
      } catch (err) {
        console.debug('Location name unavailable; using GPS coordinates:', err)
      } finally {
        onValidityChange?.(true)
        setInputValue(formattedLocation)
        updateURLWithLocation(coordinates.latitude, coordinates.longitude, formattedLocation)
        setIsReverseGeocoding(false)
      }
    }

    reverseGeocode()
  }, [
    coordinates,
    source,
    loading,
    clientReady,
    client,
    isReverseGeocoding,
    updateURLWithLocation,
    onValidityChange,
  ])

  // Reset selected index when predictions change
  useEffect(() => {
    setSelectedIndex(-1)
  }, [predictions])

  // Handle keyboard navigation
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!showDropdown) return

    // Total items = 1 (Current Location) + predictions.length + (1 if user input shown)
    const totalItems = 1 + predictions.length

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault()
        setSelectedIndex((prev) => (prev < totalItems - 1 ? prev + 1 : prev))
        break
      case 'ArrowUp':
        e.preventDefault()
        setSelectedIndex((prev) => (prev > 0 ? prev - 1 : -1))
        break
      case 'Enter':
        e.preventDefault()
        if (selectedIndex === -1) {
          const first = predictions[0]
          if (first) handlePlaceSelect(first.id, first.description)
          return
        }

        // Index 0 = Current Location
        if (selectedIndex === 0) {
          handleCurrentLocation()
        }
        // Index 1 to predictions.length = predictions
        else if (selectedIndex <= predictions.length) {
          const prediction = predictions[selectedIndex - 1]
          handlePlaceSelect(prediction.id, prediction.description)
        }
        break
      case 'Escape':
        e.preventDefault()
        setShowDropdown(false)
        setSelectedIndex(-1)
        break
    }
  }

  // Fetch suggestions; a response that arrives after a newer keystroke is dropped
  const fetchSuggestions = async (value: string, seq: number) => {
    try {
      const suggestions = await client.suggest(value)
      if (seq === suggestSeq.current) setPredictions(suggestions)
    } catch (err) {
      console.error('Autocomplete error:', err)
      if (seq === suggestSeq.current) setPredictions([])
    }
  }

  // Handle input change and fetch predictions
  const handleInputChange = (value: string) => {
    setInputValue(value)
    setLocationError('')
    onValidityChange?.(false)

    const seq = ++suggestSeq.current
    if (suggestTimer.current) clearTimeout(suggestTimer.current)

    if (!value.trim()) {
      setPredictions([])
      setShowDropdown(false)
      return
    }

    setShowDropdown(true)

    if (client.debounceMs > 0) {
      suggestTimer.current = setTimeout(() => void fetchSuggestions(value, seq), client.debounceMs)
    } else {
      void fetchSuggestions(value, seq)
    }
  }

  // Handle "Current Location" selection
  const handleCurrentLocation = () => {
    geolocationRequested.current = true
    setLocationError('')
    onValidityChange?.(false)
    setHoverText('') // Clear hover text immediately to prevent flash
    setInputValue('Getting location...') // Show loading state
    setShowDropdown(false)
    requestLocation() // This will trigger the reverse geocoding useEffect
  }

  // Handle place selection from autocomplete
  const handlePlaceSelect = async (placeId: string, description: string) => {
    // Clear hover text immediately to prevent flash
    setHoverText('')
    // Set input value immediately so text stays visible
    setInputValue(description)
    // Drop any suggestion response still in flight
    suggestSeq.current++
    if (suggestTimer.current) clearTimeout(suggestTimer.current)

    try {
      const resolved = await client.resolve(placeId, description)
      const name = resolved?.displayName || description
      const coords = resolved && {
        latitude: resolved.latitude,
        longitude: resolved.longitude,
      }

      if (!coords || !isValidCoordinates(coords) || !name.trim()) {
        setLocationError('Location unavailable. Choose another suggestion.')
        onValidityChange?.(false)
        return
      }

      // Use the suggestion text as display name (e.g., "Oakland, CA")
      onValidityChange?.(true)
      setManualLocation(coords, name)
      // Update URL with location params
      updateURLWithLocation(coords.latitude, coords.longitude, name)
      setShowDropdown(false)
      setPredictions([])
      // Don't call onLocationChange - let user press Enter to submit
    } catch (err) {
      console.error('Error fetching place details:', err)
    }
  }

  return (
    <div style={{ position: 'relative', width: fullWidth ? '100%' : 'auto' }}>
      <TextField
        ref={inputRef}
        value={hoverText || inputValue}
        onChange={(e) => {
          handleInputChange(e.target.value)
          setHoverText('')
        }}
        onKeyDown={handleKeyDown}
        onFocus={() => {
          // Always show dropdown on focus (with Current Location option)
          setShowDropdown(true)
        }}
        onBlur={() => {
          // Delay hiding dropdown to allow clicking on items
          setTimeout(() => {
            setShowDropdown(false)
            setHoverText('')
            setSelectedIndex(-1)
          }, 200)
        }}
        label="Where?"
        helperText={locationError || undefined}
        error={Boolean(locationError)}
        placeholder="City, state, or ZIP"
        size={size}
        fullWidth={fullWidth}
        autoComplete="off"
        inputProps={{
          role: 'combobox',
          'aria-label': 'Location search',
          'aria-autocomplete': 'list',
          'aria-controls': 'location-suggestions',
          'aria-expanded': showDropdown,
          'aria-activedescendant':
            selectedIndex >= 0 ? `location-option-${selectedIndex}` : undefined,
        }}
        InputProps={{
          endAdornment: loading ? <CircularProgress size={20} /> : null,
        }}
        sx={{
          '& .MuiOutlinedInput-root': {
            backgroundColor: 'transparent',
          },
        }}
      />

      {/* Dropdown */}
      {showDropdown && (
        <div
          id="location-suggestions"
          role="listbox"
          aria-label="Location suggestions"
          style={{
            position: 'absolute',
            top: '100%',
            left: 0,
            right: 0,
            zIndex: 1300,
            marginTop: '8px',
            backgroundColor: 'white',
            borderRadius: '8px',
            boxShadow: '0 4px 16px rgba(0,0,0,0.15)',
            maxHeight: '350px',
            overflowY: 'auto',
          }}
        >
          {/* Current Location option - always show first */}
          <MenuItem
            id="location-option-0"
            role="option"
            aria-selected={selectedIndex === 0}
            onClick={handleCurrentLocation}
            onMouseEnter={() => {
              setHoverText('Current Location')
              setSelectedIndex(0)
            }}
            onMouseLeave={() => setHoverText('')}
            sx={{
              borderBottom: predictions.length > 0 ? '1px solid' : 'none',
              borderColor: 'divider',
              py: 1.5,
              px: 2,
              backgroundColor: selectedIndex === 0 ? 'rgba(0, 0, 0, 0.08)' : 'transparent',
              '&:hover': {
                backgroundColor: 'rgba(0, 0, 0, 0.04)',
              },
            }}
          >
            <ListItemIcon sx={{ minWidth: 40 }}>
              <MyLocationIcon sx={{ color: '#1976d2', fontSize: 20 }} />
            </ListItemIcon>
            <ListItemText
              primary="Current Location"
              primaryTypographyProps={{
                sx: {
                  color: 'text.primary',
                  fontSize: '0.95rem',
                  fontWeight: 500,
                  textAlign: 'left',
                },
              }}
            />
          </MenuItem>

          {/* Autocomplete predictions */}
          {predictions.map((prediction, index) => (
            <MenuItem
              key={prediction.id}
              id={`location-option-${index + 1}`}
              role="option"
              aria-selected={selectedIndex === index + 1}
              onClick={() => handlePlaceSelect(prediction.id, prediction.description)}
              onMouseEnter={() => {
                setHoverText(prediction.description)
                setSelectedIndex(index + 1) // +1 because index 0 is Current Location
              }}
              onMouseLeave={() => setHoverText('')}
              sx={{
                py: 1.5,
                px: 2,
                backgroundColor:
                  selectedIndex === index + 1 ? 'rgba(0, 0, 0, 0.08)' : 'transparent',
                '&:hover': {
                  backgroundColor: 'rgba(0, 0, 0, 0.04)',
                },
              }}
            >
              <ListItemIcon sx={{ minWidth: 40 }}>
                <PlaceIcon sx={{ color: 'text.secondary', fontSize: 20 }} />
              </ListItemIcon>
              <ListItemText
                primary={prediction.mainText ?? prediction.description}
                secondary={prediction.secondaryText}
                primaryTypographyProps={{
                  sx: {
                    color: 'text.primary',
                    fontSize: '0.95rem',
                    fontWeight: 500,
                    textAlign: 'left',
                  },
                }}
                secondaryTypographyProps={{
                  sx: {
                    color: 'text.secondary',
                    fontSize: '0.85rem',
                    textAlign: 'left',
                  },
                }}
              />
            </MenuItem>
          ))}

          {inputValue.trim() && predictions.length === 0 && !loading && (
            <MenuItem disabled sx={{ whiteSpace: 'normal', fontSize: '0.875rem' }}>
              Type a city, state, or ZIP and choose a suggestion.
            </MenuItem>
          )}
        </div>
      )}
    </div>
  )
}

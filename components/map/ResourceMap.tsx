'use client'

import dynamic from 'next/dynamic'
import { Box, CircularProgress } from '@mui/material'
import { useMapProvider } from './MapProviderContext'
import type { ResourceMapProps } from './resource-map-shared'

export type { MapFocusRequest, ResourceMapProps, ResourceMapResource } from './resource-map-shared'
export { buildInfoContent } from './resource-map-shared'

function MapLoading() {
  return (
    <Box
      sx={{
        height: '100%',
        minHeight: 200,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        bgcolor: 'grey.100',
      }}
    >
      <CircularProgress size={32} />
    </Box>
  )
}

// Each engine loads only when selected, so the other one's code never reaches the browser.
const GoogleResourceMap = dynamic(
  () => import('./google/GoogleResourceMap').then((module) => module.GoogleResourceMap),
  { ssr: false, loading: MapLoading }
)
const LeafletResourceMap = dynamic(
  () => import('./leaflet/LeafletResourceMap').then((module) => module.LeafletResourceMap),
  { ssr: false, loading: MapLoading }
)

/**
 * The search/browse map. The engine comes from MAP_PROVIDER (lib/maps/provider-config.ts):
 * Leaflet with free tiles by default, Google when configured. Both take the same props.
 */
export function ResourceMap(props: ResourceMapProps) {
  const { map } = useMapProvider()
  return map === 'google' ? <GoogleResourceMap {...props} /> : <LeafletResourceMap {...props} />
}

export default ResourceMap

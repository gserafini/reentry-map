'use client'

import dynamic from 'next/dynamic'
import { Box, CircularProgress } from '@mui/material'
import { useMapProvider } from './MapProviderContext'
import type { SingleResourceMapProps } from './single-map-shared'

export type { ServiceAreaBoundaryPayload, SingleResourceMapProps } from './single-map-shared'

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

const GoogleSingleResourceMap = dynamic(
  () => import('./google/GoogleSingleResourceMap').then((module) => module.GoogleSingleResourceMap),
  { ssr: false, loading: MapLoading }
)
const LeafletSingleResourceMap = dynamic(
  () =>
    import('./leaflet/LeafletSingleResourceMap').then((module) => module.LeafletSingleResourceMap),
  { ssr: false, loading: MapLoading }
)

/** The single-listing map; engine chosen by MAP_PROVIDER like ResourceMap. */
export function SingleResourceMap(props: SingleResourceMapProps) {
  const { map } = useMapProvider()
  return map === 'google' ? (
    <GoogleSingleResourceMap {...props} />
  ) : (
    <LeafletSingleResourceMap {...props} />
  )
}

export default SingleResourceMap

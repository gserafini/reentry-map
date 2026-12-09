'use client'

import { createContext, useContext, type ReactNode } from 'react'
import { DEFAULT_MAP_PROVIDER_CONFIG, type MapProviderConfig } from '@/lib/maps/provider-config'

const MapProviderContext = createContext<MapProviderConfig>(DEFAULT_MAP_PROVIDER_CONFIG)

/** Supplies the server's map and place-search provider choice to client components. */
export function MapProviderProvider({
  config,
  children,
}: {
  config: MapProviderConfig
  children: ReactNode
}) {
  return <MapProviderContext.Provider value={config}>{children}</MapProviderContext.Provider>
}

export function useMapProvider(): MapProviderConfig {
  return useContext(MapProviderContext)
}

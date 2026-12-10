'use client'

import { AppRouterCacheProvider } from '@mui/material-nextjs/v16-appRouter'
import { ThemeProvider as MuiThemeProvider, createTheme, CssBaseline } from '@mui/material'
import { ThemeProvider as NextThemesProvider, useTheme } from 'next-themes'
import { SessionProvider } from 'next-auth/react'
import { useEffect, useState } from 'react'
import { LocationProvider } from '@/lib/context/LocationContext'
import { FavoritesProvider } from '@/lib/context/FavoritesContext'
import { PWAWrapper } from '@/components/pwa/PWAWrapper'
import { retireOldAnalyticsStorage } from '@/lib/analytics/usage-taps'

// Shared component defaults: every loading spinner has an accessible name (axe
// aria-progressbar-name, found by visitor journey J5).
const components = {
  MuiCircularProgress: { defaultProps: { 'aria-label': 'Loading' } },
}

// Create MUI theme with dark mode support
const lightTheme = createTheme({
  palette: {
    mode: 'light',
    primary: { main: '#1565c0' },
  },
  components,
})

const darkTheme = createTheme({
  palette: {
    mode: 'dark',
  },
  components,
})

function MuiThemeWrapper({ children }: { children: React.ReactNode }) {
  const { theme, systemTheme } = useTheme()
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
  }, [])

  if (!mounted) {
    // Prevent hydration mismatch by rendering light theme on server
    return <MuiThemeProvider theme={lightTheme}>{children}</MuiThemeProvider>
  }

  const currentTheme = theme === 'system' ? systemTheme : theme
  const muiTheme = currentTheme === 'dark' ? darkTheme : lightTheme

  return <MuiThemeProvider theme={muiTheme}>{children}</MuiThemeProvider>
}

export function Providers({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    retireOldAnalyticsStorage()
  }, [])
  return (
    <AppRouterCacheProvider>
      <SessionProvider>
        <NextThemesProvider
          attribute="class"
          defaultTheme="system"
          enableSystem
          disableTransitionOnChange
        >
          <MuiThemeWrapper>
            <CssBaseline />
            <LocationProvider>
              <FavoritesProvider>
                {children}
                <PWAWrapper />
              </FavoritesProvider>
            </LocationProvider>
          </MuiThemeWrapper>
        </NextThemesProvider>
      </SessionProvider>
    </AppRouterCacheProvider>
  )
}

'use client'

import Link from 'next/link'
import { BottomNavigation, BottomNavigationAction, Paper, Box } from '@mui/material'
import {
  Home as HomeIcon,
  Search as SearchIcon,
  Favorite as FavoriteIcon,
  Person as PersonIcon,
} from '@mui/icons-material'
import { usePathname } from 'next/navigation'

const TABS = [
  { value: 'home', label: 'Home', href: '/', icon: <HomeIcon /> },
  { value: 'search', label: 'Search', href: '/resources', icon: <SearchIcon /> },
  { value: 'saved', label: 'Saved', href: '/favorites', icon: <FavoriteIcon /> },
  // /profile sends signed-out visitors to sign in.
  { value: 'account', label: 'Account', href: '/profile', icon: <PersonIcon /> },
] as const

type TabValue = (typeof TABS)[number]['value']

function getCurrentTab(pathname: string | null): TabValue | false {
  if (!pathname) return false
  if (pathname === '/') return 'home'
  if (/^\/(resources|search)(\/|$)/.test(pathname)) return 'search'
  if (/^\/favorites(\/|$)/.test(pathname)) return 'saved'
  if (/^\/(profile|auth|my-suggestions)(\/|$)/.test(pathname)) return 'account'
  // Listing, city and category pages are not one of the tabs.
  return false
}

export function BottomNav() {
  const pathname = usePathname()
  const current = getCurrentTab(pathname)

  return (
    <Box sx={{ display: { xs: 'block', md: 'none' } }}>
      <Paper
        component="nav"
        aria-label="App navigation"
        sx={{
          position: 'fixed',
          bottom: 0,
          left: 0,
          right: 0,
          zIndex: 1000,
          pb: 'env(safe-area-inset-bottom)',
        }}
        elevation={3}
      >
        <BottomNavigation value={current} showLabels sx={{ height: 56 }}>
          {TABS.map((tab) => (
            <BottomNavigationAction
              key={tab.value}
              value={tab.value}
              label={tab.label}
              icon={tab.icon}
              component={Link}
              href={tab.href}
              aria-current={current === tab.value ? 'page' : undefined}
            />
          ))}
        </BottomNavigation>
      </Paper>
      {/* Keeps the footer clear of the fixed bar. */}
      <Box sx={{ height: 'calc(56px + env(safe-area-inset-bottom))' }} />
    </Box>
  )
}

'use client'

import { useEffect, useState } from 'react'
import {
  AppBar as MuiAppBar,
  Toolbar,
  IconButton,
  Box,
  Container,
  Button,
  ButtonBase,
  Drawer,
  Stack,
  Slide,
  Typography,
  useMediaQuery,
  useScrollTrigger,
} from '@mui/material'
import { Menu as MenuIcon, Close, Search as SearchIcon } from '@mui/icons-material'
import Link from 'next/link'
import Image from 'next/image'
import { usePathname, useSearchParams } from 'next/navigation'
import { theme } from '@/lib/theme'
import { HeroSearch } from '@/components/search/HeroSearch'
import { getPathLocation } from '@/lib/utils/search-location'

interface AppBarProps {
  authButton?: React.ReactNode
  showSearch?: boolean
  isAuthenticated?: boolean
}
const links = [
  { href: '/resources', label: 'Resources' },
  { href: '/favorites', label: 'Saved resources' },
  { href: '/suggest-resource', label: 'Suggest a resource' },
]

/**
 * Site header. The brand bar stays reachable (on phones it slides away while
 * reading and returns when scrolling up); the search form sits below it and
 * scrolls with the page so listings get the screen. On phones the search form
 * starts as one tap target.
 */
export function AppBar({ authButton, showSearch = false }: AppBarProps) {
  const params = useSearchParams()
  const pathname = usePathname()
  const [menuOpen, setMenuOpen] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  // Matches the md breakpoint without requiring a theme provider.
  const isDesktop = useMediaQuery('(min-width:900px)')
  const scrolledDown = useScrollTrigger({ threshold: 80 })
  const hideBar = !isDesktop && scrolledDown && !menuOpen

  // Start collapsed again on each new page.
  useEffect(() => {
    setSearchOpen(false)
  }, [pathname])

  useEffect(() => {
    if (!searchOpen) return
    const input = document.querySelector<HTMLInputElement>('#hero-search input')
    input?.focus()
  }, [searchOpen])

  const query = params.get('search')?.trim()
  const place = params.get('locationName')?.trim() || getPathLocation(pathname)?.label
  const searchSummary = [query, place].filter(Boolean).join(' · ')

  return (
    <>
      <Slide appear={false} direction="down" in={!hideBar}>
        <MuiAppBar
          position="sticky"
          elevation={1}
          sx={{ bgcolor: theme.colors.brand, color: theme.colors.brandText }}
        >
          <Container maxWidth="lg">
            <Toolbar disableGutters sx={{ gap: 1, minHeight: { xs: 52, md: 64 } }}>
              <Link
                href="/"
                aria-label="Reentry Map home"
                style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}
              >
                <Box
                  component="span"
                  sx={{ display: 'flex', width: { xs: 148, md: 180 }, '& img': { width: '100%' } }}
                >
                  <Image
                    src="/ReentryMap_logo_400x100.png"
                    alt="Reentry Map"
                    width={180}
                    height={45}
                    priority
                    style={{ objectFit: 'contain', height: 'auto' }}
                  />
                </Box>
              </Link>
              <Box sx={{ flex: 1 }} />
              <Box
                component="nav"
                aria-label="Main navigation"
                sx={{ display: { xs: 'none', md: 'flex' }, gap: 1 }}
              >
                {links.map((link) => (
                  <Button key={link.href} component={Link} href={link.href} color="inherit">
                    {link.label}
                  </Button>
                ))}
              </Box>
              <Box sx={{ display: { xs: 'none', sm: 'block' } }}>{authButton}</Box>
              <IconButton
                color="inherit"
                aria-label="Open menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen(true)}
                sx={{ display: { md: 'none' } }}
              >
                <MenuIcon />
              </IconButton>
            </Toolbar>
          </Container>
        </MuiAppBar>
      </Slide>
      {showSearch && (
        <Box
          component="section"
          aria-label="Search for help"
          sx={{ bgcolor: '#f5f5f5', borderBottom: '1px solid rgba(0,0,0,.08)' }}
        >
          <Container maxWidth="lg" sx={{ py: { xs: 0.75, sm: 1 } }}>
            {/* Phones: one compact tap target until the visitor wants to search. */}
            <ButtonBase
              onClick={() => setSearchOpen(true)}
              aria-expanded={searchOpen}
              aria-controls="hero-search"
              aria-label={
                searchSummary ? `Search for help. Current search: ${searchSummary}` : undefined
              }
              sx={{
                display: { xs: searchOpen ? 'none' : 'flex', sm: 'none' },
                width: '100%',
                justifyContent: 'flex-start',
                gap: 1,
                minHeight: 44,
                px: 1.5,
                bgcolor: 'background.paper',
                border: '1px solid rgba(0,0,0,.23)',
                borderRadius: 2,
                color: 'text.secondary',
                textAlign: 'left',
              }}
            >
              <SearchIcon fontSize="small" color="primary" />
              <Typography
                component="span"
                variant="body2"
                noWrap
                sx={{ flex: 1, minWidth: 0, fontSize: '1rem' }}
              >
                {searchSummary || 'Search for help'}
              </Typography>
            </ButtonBase>
            <Box sx={{ display: { xs: searchOpen ? 'block' : 'none', sm: 'block' } }}>
              <HeroSearch initialValue={params.get('search') || ''} />
            </Box>
          </Container>
        </Box>
      )}
      <Drawer anchor="right" open={menuOpen} onClose={() => setMenuOpen(false)}>
        <Box sx={{ width: 280, p: 2 }}>
          <Box sx={{ textAlign: 'right' }}>
            <IconButton aria-label="Close menu" onClick={() => setMenuOpen(false)}>
              <Close />
            </IconButton>
          </Box>
          <Stack component="nav" aria-label="Mobile navigation" spacing={1}>
            {links.map((link) => (
              <Button
                key={link.href}
                component={Link}
                href={link.href}
                onClick={() => setMenuOpen(false)}
                sx={{ justifyContent: 'flex-start', minHeight: 48 }}
              >
                {link.label}
              </Button>
            ))}
            {authButton}
          </Stack>
        </Box>
      </Drawer>
    </>
  )
}

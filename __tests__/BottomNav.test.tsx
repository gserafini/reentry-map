import { describe, expect, it } from 'vitest'
import { render, screen, setMockPathname } from '@/__tests__/test-utils'
import { BottomNav } from '@/components/layout/BottomNav'

describe('mobile bottom navigation', () => {
  it('links Account to an existing page instead of the removed /protected route', () => {
    setMockPathname('/')
    render(<BottomNav />)
    const account = screen.getByRole('link', { name: /Account/ })
    expect(account).toHaveAttribute('href', '/profile')
    expect(screen.queryByRole('link', { name: /protected/ })).not.toBeInTheDocument()
  })

  it('uses real links for every tab', () => {
    setMockPathname('/')
    render(<BottomNav />)
    expect(screen.getByRole('link', { name: /Home/ })).toHaveAttribute('href', '/')
    expect(screen.getByRole('link', { name: /Search/ })).toHaveAttribute('href', '/resources')
    expect(screen.getByRole('link', { name: /Saved/ })).toHaveAttribute('href', '/favorites')
  })

  it('does not claim Home is the current page on a listing page', () => {
    setMockPathname('/ky/somerset/rtec-pulaski-county-demand-response-rides')
    render(<BottomNav />)
    expect(screen.getByRole('link', { name: /Home/ })).not.toHaveAttribute('aria-current')
  })

  it.each([
    ['/', /Home/],
    ['/search', /Search/],
    ['/resources', /Search/],
    ['/favorites', /Saved/],
    ['/profile', /Account/],
    ['/auth/login', /Account/],
  ])('marks the current tab on %s', (path, name) => {
    setMockPathname(path)
    render(<BottomNav />)
    expect(screen.getByRole('link', { name })).toHaveAttribute('aria-current', 'page')
  })
})

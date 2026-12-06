import { describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent, within } from '@/__tests__/test-utils'
import { AppBar } from '@/components/layout/AppBar'
vi.mock('@/components/search/HeroSearch', () => ({
  HeroSearch: () => (
    <form aria-label="Find resources" id="hero-search">
      <input aria-label="What do you need?" />
    </form>
  ),
}))

describe('app navigation', () => {
  it('mounts one search form only when requested', () => {
    const { rerender, container } = render(<AppBar showSearch={true} />)
    expect(container.querySelectorAll('form[aria-label="Find resources"]')).toHaveLength(1)
    rerender(<AppBar showSearch={false} />)
    expect(container.querySelectorAll('form[aria-label="Find resources"]')).toHaveLength(0)
  })

  it('keeps the search form out of the sticky top bar so it scrolls away', () => {
    render(<AppBar showSearch={true} />)
    const banner = screen.getByRole('banner')
    expect(within(banner).queryByRole('form', { hidden: true })).not.toBeInTheDocument()
    expect(banner.querySelector('#hero-search')).toBeNull()
  })

  it('collapses search on phones into one tap target that opens the full form', () => {
    render(<AppBar showSearch={true} />)
    const toggle = screen.getByRole('button', { name: /Search for help/ })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(toggle)
    expect(screen.getByRole('form', { name: 'Find resources' })).toBeVisible()
  })

  it('opens a mobile menu containing the guest saved list', () => {
    render(<AppBar />)
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    expect(screen.getByRole('navigation', { name: 'Mobile navigation' })).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'Saved resources' }).length).toBeGreaterThan(0)
  })
})

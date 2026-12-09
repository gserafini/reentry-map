import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@/__tests__/test-utils'
import ProfilePage from '@/app/profile/page'

vi.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'u1', email: 'member@example.test' },
    isLoading: false,
    isAuthenticated: true,
    signOut: vi.fn(),
  }),
}))
vi.mock('@/lib/hooks/useGravatar', () => ({ useGravatar: () => ({ gravatarUrl: null }) }))

describe('Profile activity (B116)', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        Response.json({
          data: {
            id: 'u1',
            email: 'member@example.test',
            name: 'Jordan',
            phone: null,
            avatar_url: null,
            is_admin: false,
            created_at: '2025-01-01T00:00:00Z',
            updated_at: '2025-01-01T00:00:00Z',
          },
          activity: { favorites: 3, reviews: 1 },
        })
      )
    )
  })
  afterEach(() => vi.unstubAllGlobals())

  it("shows the member's real saved and review counts", async () => {
    render(<ProfilePage />)
    const favorites = (await screen.findByText('Saved resources')).parentElement!
    const reviews = screen.getByText('Written reviews').parentElement!
    expect(favorites).toHaveTextContent('3')
    expect(reviews).toHaveTextContent('1')
  })
})

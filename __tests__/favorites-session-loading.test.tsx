import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { FavoritesProvider, useFavorites } from '@/lib/context/FavoritesContext'

const session = vi.hoisted(() => ({ value: { data: null as unknown, status: 'loading' } }))
vi.mock('next-auth/react', () => ({ useSession: () => session.value }))

function Probe() {
  const { isLoading } = useFavorites()
  return <div>{isLoading ? 'favorites loading' : 'favorites ready'}</div>
}

// Found by journey J9: a tap on save before the session loaded saved a signed-in visitor's
// resource to the device instead of the account.
describe('favorites while the sign-in session is loading', () => {
  it('reports loading (so the save button waits) until the session is known', () => {
    session.value = { data: null, status: 'loading' }
    render(
      <FavoritesProvider>
        <Probe />
      </FavoritesProvider>
    )
    expect(screen.getByText('favorites loading')).toBeInTheDocument()
  })
  it('is ready for a guest once the session says unauthenticated', () => {
    session.value = { data: null, status: 'unauthenticated' }
    render(
      <FavoritesProvider>
        <Probe />
      </FavoritesProvider>
    )
    expect(screen.getByText('favorites ready')).toBeInTheDocument()
  })
})

import { describe, expect, it, vi, beforeEach } from 'vitest'
import {
  render,
  screen,
  fireEvent,
  getMockRouter,
  setMockSearchParams,
  resetRouterMocks,
} from '@/__tests__/test-utils'
import LoginPage from '@/app/auth/login/page'

const auth = vi.hoisted(() => ({ isAuthenticated: false }))
vi.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({ isAuthenticated: auth.isAuthenticated, isLoading: false }),
}))
vi.mock('@/components/auth/AuthModal', () => ({
  AuthModal: (props: { onClose: () => void; onSuccess?: () => void }) => (
    <div>
      <button onClick={() => (props.onSuccess ?? props.onClose)()}>Signed in</button>
      <button onClick={props.onClose}>Dismiss</button>
    </div>
  ),
}))

describe('login page after sign-in (B118)', () => {
  beforeEach(() => {
    resetRouterMocks()
    auth.isAuthenticated = false
    setMockSearchParams({ redirect: '/profile' })
  })

  it('does not go back a page when sign-in succeeds', () => {
    render(<LoginPage />)
    fireEvent.click(screen.getByText('Signed in'))
    expect(getMockRouter().back).not.toHaveBeenCalled()
  })

  it('goes to the redirect target once signed in', () => {
    auth.isAuthenticated = true
    render(<LoginPage />)
    expect(getMockRouter().push).toHaveBeenCalledWith('/profile')
  })

  it('still goes back when the visitor dismisses the dialog', () => {
    render(<LoginPage />)
    fireEvent.click(screen.getByText('Dismiss'))
    expect(getMockRouter().back).toHaveBeenCalled()
  })
})

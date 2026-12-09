import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@/__tests__/test-utils'
import SignUpPage from '@/app/auth/sign-up/page'

const flags = vi.fn()
vi.mock('@/lib/api/settings-client', () => ({ getFeatureFlags: () => flags() }))
vi.mock('@/components/sign-up-form', () => ({ SignUpForm: () => <div>Email sign-up form</div> }))
vi.mock('@/components/auth/PhoneAuth', () => ({ PhoneAuth: () => <div>Phone sign-up form</div> }))

describe('sign-up page phone option (B115)', () => {
  beforeEach(() => flags.mockReset())

  it('offers only email while SMS sign-in is off', async () => {
    flags.mockResolvedValue({ smsAuth: false, smsProviderConfigured: false })
    render(<SignUpPage />)
    expect(await screen.findByText('Email sign-up form')).toBeInTheDocument()
    await waitFor(() => expect(flags).toHaveBeenCalled())
    expect(screen.queryByRole('tab', { name: 'Phone' })).toBeNull()
  })

  it('offers phone when SMS sign-in is on and a provider is configured', async () => {
    flags.mockResolvedValue({ smsAuth: true, smsProviderConfigured: true })
    render(<SignUpPage />)
    expect(await screen.findByRole('tab', { name: 'Phone' })).toBeInTheDocument()
  })
})

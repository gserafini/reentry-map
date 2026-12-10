import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import AdminSuggestionsPage from '@/app/admin/suggestions/page'
import AdminUpdatesPage from '@/app/admin/updates/page'

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }))
vi.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'admin-1' }, isLoading: false, isAuthenticated: true }),
}))
vi.mock('@/lib/utils/admin', () => ({ checkCurrentUserIsAdmin: vi.fn().mockResolvedValue(true) }))

function serve(data: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({ ok: true, json: async () => ({ data, error: null }) })
  )
}

const suggestion = {
  id: 's1',
  name: 'Benicia Food Share',
  category: 'food',
  description: 'Groceries every week',
  address: '250 East L Street, Benicia, CA 94510',
  phone: '(707) 555-0143',
  website: 'https://example.org/food',
  email: 'intake@example.org',
  hours: 'Mon-Fri 9am-5pm',
  latitude: 38.05271,
  longitude: -122.15663,
  reason: 'I volunteer there; they now open on Saturdays too',
  status: 'pending',
  created_at: '2026-12-10T10:00:00Z',
  review_notes: null,
}

describe('admin review queues show what was submitted (B121, B122)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('the suggestions card shows email, hours, location and the submitter notes', async () => {
    serve([suggestion])
    render(<AdminSuggestionsPage />)
    const card = (await screen.findByText('Benicia Food Share')).closest(
      '.MuiCard-root'
    ) as HTMLElement
    const c = within(card)
    expect(c.getByText('intake@example.org')).toBeInTheDocument()
    expect(c.getByText('Mon-Fri 9am-5pm')).toBeInTheDocument()
    expect(card.textContent).toContain('38.05271, -122.15663')
    expect(c.getByText('I volunteer there; they now open on Saturdays too')).toBeInTheDocument()
    expect(c.getByRole('link', { name: 'intake@example.org' })).toHaveAttribute(
      'href',
      'mailto:intake@example.org'
    )
  })

  it('shows hours submitted as a weekly schedule in plain words', async () => {
    serve([
      { ...suggestion, hours: { monday: '9:00 AM - 5:00 PM', saturday: '10:00 AM - 2:00 PM' } },
    ])
    render(<AdminSuggestionsPage />)
    const card = (await screen.findByText('Benicia Food Share')).closest(
      '.MuiCard-root'
    ) as HTMLElement
    expect(card.textContent).toContain('Monday: 9:00 AM - 5:00 PM')
    expect(card.textContent).toContain('Saturday: 10:00 AM - 2:00 PM')
    expect(card.textContent).not.toContain('[object Object]')
  })

  it('the reports card names the listing and the reporter from the API fields', async () => {
    serve([
      {
        id: 'u1',
        resource_id: 'r1',
        resource_name: 'Benicia Community Food Pantry',
        user_email: 'reporter@example.org',
        user_phone: null,
        update_type: 'phone_wrong',
        description: 'The number rings a fax machine',
        new_value: '(707) 555-0199',
        status: 'pending',
        created_at: '2026-12-10T10:00:00Z',
      },
    ])
    render(<AdminUpdatesPage />)
    const card = (await screen.findByText(/rings a fax machine/)).closest(
      '.MuiCard-root'
    ) as HTMLElement
    expect(
      within(card).getByRole('heading', { name: 'Benicia Community Food Pantry' })
    ).toBeInTheDocument()
    expect(card.textContent).not.toContain('Unknown Resource')
    expect(card.textContent).toContain('Reported by: reporter@example.org')
  })
})

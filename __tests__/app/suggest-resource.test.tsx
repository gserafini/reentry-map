import { describe, expect, it, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, act, within } from '@/__tests__/test-utils'
import SuggestResourcePage from '@/app/suggest-resource/page'

const submitSuggestion = vi.fn()
vi.mock('@/lib/api/suggestions-client', () => ({
  submitSuggestion: (payload: unknown) => submitSuggestion(payload),
}))
vi.mock('@/lib/hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 'user-1' }, isLoading: false, isAuthenticated: true }),
}))
vi.mock('@/lib/utils/geocoding', () => ({
  geocodeAddress: vi.fn(async () => ({ latitude: 38.05, longitude: -122.16 })),
}))

const type = (label: RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } })

async function fillForm() {
  type(/Resource Name/, 'Benicia Test Pantry')
  fireEvent.mouseDown(screen.getByRole('combobox', { name: /Category/ }))
  fireEvent.click(within(screen.getByRole('listbox')).getByText('Food'))
  type(/^Address/, '150 East K St, Benicia, CA')
  fireEvent.click(screen.getByRole('button', { name: /Geocode/ }))
  await waitFor(() => expect(screen.getByRole('button', { name: /Geocode/ })).toBeEnabled())
  type(/Phone Number/, '707-555-0100')
  type(/^Email/, 'pantry@example.org')
  type(/Hours of Operation/, 'Tue and Thu 10 AM - 1 PM')
}

describe('Suggest a Resource form (B114)', () => {
  beforeEach(() => {
    submitSuggestion.mockReset()
    submitSuggestion.mockResolvedValue({ data: { id: 's1' }, error: null })
  })

  it('sends every field the visitor filled in, including email, hours and the geocoded point', async () => {
    render(<SuggestResourcePage />)
    await fillForm()
    fireEvent.click(screen.getByRole('button', { name: /^Submit Suggestion/ }))
    await waitFor(() => expect(submitSuggestion).toHaveBeenCalledTimes(1))
    expect(submitSuggestion.mock.calls[0][0]).toMatchObject({
      name: 'Benicia Test Pantry',
      category: 'food',
      address: '150 East K St, Benicia, CA',
      phone: '707-555-0100',
      email: 'pantry@example.org',
      hours: 'Tue and Thu 10 AM - 1 PM',
      latitude: 38.05,
      longitude: -122.16,
    })
  })

  it('Ctrl+S submits the latest values of every field', async () => {
    render(<SuggestResourcePage />)
    await fillForm()
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true }))
    })
    await waitFor(() => expect(submitSuggestion).toHaveBeenCalledTimes(1))
    expect(submitSuggestion.mock.calls[0][0]).toMatchObject({
      phone: '707-555-0100',
      email: 'pantry@example.org',
      hours: 'Tue and Thu 10 AM - 1 PM',
    })
  })
})

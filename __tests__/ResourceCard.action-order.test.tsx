import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ResourceCard from '@/components/resources/ResourceCard'
const countTap = vi.hoisted(() => vi.fn())
vi.mock('@/lib/context/LocationContext', () => ({ useUserLocation: () => ({ coordinates: null }) }))
vi.mock('@/components/user/FavoriteButton', () => ({ FavoriteButton: () => <button>Save</button> }))
vi.mock('@/lib/analytics/usage-taps', () => ({ countTap }))
describe('resource card contact hierarchy', () => {
  beforeEach(() => {
    countTap.mockClear()
  })

  it('puts contact after the service summary and before address and eligibility details', () => {
    render(
      <ResourceCard
        resource={{
          id: 'physical',
          name: 'Housing support',
          primary_category: 'housing',
          services_offered: ['Emergency shelter', 'Housing applications'],
          phone: '214-555-0100',
          address: '123 Main Street',
          eligibility_requirements: 'Adults returning to Dallas',
          address_type: 'physical',
        }}
      />
    )
    const summary = screen.getByText('Emergency shelter · Housing applications')
    const call = screen.getByRole('link', { name: 'Call Housing support' })
    const address = screen.getByTestId('resource-address')
    const eligibility = screen.getByText(/Adults returning to Dallas/)
    expect(summary.compareDocumentPosition(call) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(call.compareDocumentPosition(address) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(
      call.compareDocumentPosition(eligibility) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    fireEvent.click(call)
    expect(countTap).toHaveBeenCalledWith('call')
  })

  it.each(['website', 'directions'] as const)('counts each result-card %s tap', (action) => {
    const resourceId = '123e4567-e89b-12d3-a456-426614174000'
    render(
      <ResourceCard
        resource={{
          id: resourceId,
          name: 'Housing support',
          primary_category: 'housing',
          website: 'https://provider.example/',
          address: '123 Main Street',
          city: 'Dallas',
          state: 'TX',
          address_type: 'physical',
        }}
      />
    )

    fireEvent.click(
      action === 'website'
        ? screen.getByRole('link', { name: 'Visit Housing support website' })
        : screen.getByTestId('resource-address')
    )

    expect(countTap).toHaveBeenCalledWith(action)
  })
  it('keeps statewide coverage readable without technical map-anchor copy', () => {
    render(
      <ResourceCard
        resource={{
          id: 'area',
          name: '7More',
          address_type: 'regional',
          address: null,
          latitude: 32.77,
          longitude: -96.79,
          state: 'TX',
          service_area: { type: 'statewide', values: ['Texas'] },
        }}
      />
    )
    expect(screen.getByText('Serves all of Texas')).toBeInTheDocument()
    expect(screen.queryByText(/anchor|not a street address/i)).not.toBeInTheDocument()
  })
})

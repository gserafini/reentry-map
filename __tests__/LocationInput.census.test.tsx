import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, resetRouterMocks, setMockPathname, getMockRouter } from '@/__tests__/test-utils'
import { LocationInput } from '@/components/search/LocationInput'

const mocks = vi.hoisted(() => ({
  initGoogle: vi.fn(),
  context: {
    displayName: null as string | null,
    coordinates: null as { latitude: number; longitude: number } | null,
    source: 'manual',
    error: null as string | null,
    loading: false,
    setManualLocation: vi.fn(),
    requestLocation: vi.fn(),
  },
}))
vi.mock('@/lib/context/LocationContext', () => ({ useUserLocation: () => mocks.context }))
vi.mock('@/components/map/MapProviderContext', () => ({
  useMapProvider: () => ({ map: 'leaflet', placeSearch: 'census', tiles: {} }),
}))
vi.mock('@/lib/google-maps', () => ({ initializeGoogleMaps: mocks.initGoogle }))

const somerset = {
  id: 'place:2171688',
  label: 'Somerset, KY',
  kind: 'place',
  state: 'KY',
  latitude: 37.09,
  longitude: -84.6,
}
const kentucky = { ...somerset, id: 'state:21', label: 'Kentucky', kind: 'state' }

let routes: Record<string, unknown>
const respond = (body: unknown, status = 200) => ({
  ok: status < 400,
  status,
  json: async () => body,
})

describe('LocationInput with the census place-search provider', () => {
  beforeEach(() => {
    resetRouterMocks()
    setMockPathname('/resources')
    vi.clearAllMocks()
    mocks.context.displayName = null
    mocks.context.coordinates = null
    mocks.context.source = 'manual'
    mocks.context.error = null
    routes = {
      '/api/places/suggest': { places: [somerset, kentucky] },
      '/api/places/resolve': { place: somerset },
      '/api/places/reverse': { place: somerset },
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const path = url.split('?')[0]
        return path in routes ? respond(routes[path]) : respond({}, 404)
      })
    )
  })
  afterEach(() => vi.unstubAllGlobals())

  const typeSomer = async () => {
    render(<LocationInput />)
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'somer' } })
    return screen.findByRole('option', { name: 'Somerset KY' })
  }

  it('never loads Google', async () => {
    const option = await typeSomer()
    fireEvent.click(option)
    await waitFor(() => expect(getMockRouter().push).toHaveBeenCalled())
    expect(mocks.initGoogle).not.toHaveBeenCalled()
    expect(document.querySelector('script[src*="maps.googleapis.com"]')).toBeNull()
  })

  it('suggests from the Census API and navigates with the resolved point', async () => {
    fireEvent.click(await typeSomer())
    await waitFor(() =>
      expect(getMockRouter().push).toHaveBeenCalledWith(
        expect.stringContaining('locationName=Somerset%2C+KY'),
        { scroll: false }
      )
    )
    const url = vi.mocked(getMockRouter().push).mock.calls[0][0] as string
    expect(url).toContain('lat=37.09')
    expect(url).toContain('lng=-84.6')
    expect(mocks.context.setManualLocation).toHaveBeenCalledWith(
      { latitude: 37.09, longitude: -84.6 },
      'Somerset, KY'
    )
    expect(vi.mocked(fetch).mock.calls.map((c) => c[0])).toContain(
      '/api/places/resolve?id=place%3A2171688'
    )
  })

  it('a state suggestion becomes a state-scoped search without a point', async () => {
    routes['/api/places/resolve'] = { place: kentucky }
    render(<LocationInput />)
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'kent' } })
    fireEvent.click(await screen.findByRole('option', { name: 'Kentucky' }))
    await waitFor(() => expect(getMockRouter().push).toHaveBeenCalled())
    const url = vi.mocked(getMockRouter().push).mock.calls[0][0] as string
    expect(url).toContain('locationName=Kentucky')
    expect(url).not.toContain('lat=')
  })

  it('keeps combobox keyboard behavior: arrows move, Enter selects, Escape closes', async () => {
    await typeSomer()
    const box = screen.getByRole('combobox')
    expect(box).toHaveAttribute('aria-expanded', 'true')
    fireEvent.keyDown(box, { key: 'ArrowDown' })
    fireEvent.keyDown(box, { key: 'ArrowDown' })
    expect(box).toHaveAttribute('aria-activedescendant', 'location-option-1')
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(getMockRouter().push).toHaveBeenCalled())
    fireEvent.change(box, { target: { value: 'so' } })
    fireEvent.keyDown(box, { key: 'Escape' })
    expect(box).toHaveAttribute('aria-expanded', 'false')
  })

  it('shows an error and does not navigate when the place cannot be resolved', async () => {
    delete routes['/api/places/resolve']
    fireEvent.click(await typeSomer())
    expect(
      await screen.findByText('Location unavailable. Choose another suggestion.')
    ).toBeInTheDocument()
    expect(getMockRouter().push).not.toHaveBeenCalled()
  })

  it('names a GPS fix through the reverse endpoint', async () => {
    const { rerender } = render(<LocationInput />)
    fireEvent.focus(screen.getByRole('combobox'))
    fireEvent.click(screen.getByRole('option', { name: 'Current Location' }))
    mocks.context.coordinates = { latitude: 37.09, longitude: -84.6 }
    mocks.context.source = 'geolocation'
    rerender(<LocationInput />)
    await waitFor(() =>
      expect(getMockRouter().push).toHaveBeenCalledWith(
        expect.stringContaining('locationName=Somerset%2C+KY'),
        { scroll: false }
      )
    )
    expect(mocks.initGoogle).not.toHaveBeenCalled()
  })

  it('keeps a GPS location usable when the name lookup fails', async () => {
    delete routes['/api/places/reverse']
    const onValidityChange = vi.fn()
    const { rerender } = render(<LocationInput onValidityChange={onValidityChange} />)
    fireEvent.focus(screen.getByRole('combobox'))
    fireEvent.click(screen.getByRole('option', { name: 'Current Location' }))
    mocks.context.coordinates = { latitude: 37.09, longitude: -84.6 }
    mocks.context.source = 'geolocation'
    rerender(<LocationInput onValidityChange={onValidityChange} />)
    await waitFor(() =>
      expect(getMockRouter().push).toHaveBeenCalledWith(expect.stringContaining('lat=37.09'), {
        scroll: false,
      })
    )
    expect(onValidityChange).toHaveBeenLastCalledWith(true)
  })

  it('ignores a slow earlier response that arrives after a newer one', async () => {
    let releaseFirst: (v: unknown) => void = () => {}
    vi.mocked(fetch).mockImplementation(async (url) => {
      const q = new URL(String(url), 'http://x').searchParams.get('q')
      if (q === 'so') return new Promise((r) => (releaseFirst = r)) as Promise<Response>
      return respond({ places: [kentucky] }) as unknown as Response
    })
    render(<LocationInput />)
    const box = screen.getByRole('combobox')
    fireEvent.change(box, { target: { value: 'so' } })
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    fireEvent.change(box, { target: { value: 'somer' } })
    await screen.findByRole('option', { name: 'Kentucky' })
    await act(async () => releaseFirst(respond({ places: [somerset] })))
    expect(screen.queryByRole('option', { name: 'Somerset KY' })).toBeNull()
  })
})

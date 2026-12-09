import { beforeEach, describe, expect, it, vi } from 'vitest'

// A town with no listings of its own (Benicia, CA) used to 404; visitors and agents now get
// the services near it (found by the I058 agent trials).
const nav = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT ${url}`)
  }),
  notFound: vi.fn(() => {
    throw new Error('NOT_FOUND')
  }),
}))
vi.mock('next/navigation', () => ({
  redirect: nav.redirect,
  notFound: nav.notFound,
  permanentRedirect: vi.fn(),
}))
vi.mock('@/lib/api/seo-pages', () => ({ getCityPageData: vi.fn(async () => null) }))
const places = vi.hoisted(() => ({ suggest: vi.fn() }))
vi.mock('@/lib/server/place-search', () => ({ suggestPlaces: places.suggest }))
vi.mock('@/lib/api/resources', () => ({
  getResources: vi.fn(),
  getResourcesCount: vi.fn(),
  getCategoryCounts: vi.fn(),
  getResourcesForMap: vi.fn(),
}))
vi.mock('@/components/search/ResultsExplorer', () => ({ ResultsExplorer: () => null }))
vi.mock('@/components/seo/StructuredData', () => ({
  BreadcrumbList: () => null,
  CollectionPage: () => null,
  ItemList: () => null,
}))

import CityPage from '@/app/[state]/[city]/page'
import CategoryInCityPage from '@/app/[state]/[city]/category/[category]/page'

const benicia = {
  id: 'place:0605290',
  label: 'Benicia, CA',
  kind: 'place',
  state: 'CA',
  latitude: 38.07,
  longitude: -122.16,
}

describe('town pages without listings of their own', () => {
  beforeEach(() => vi.clearAllMocks())

  it('sends a known town to the services near it', async () => {
    places.suggest.mockResolvedValue([benicia])
    await expect(
      CityPage({
        params: Promise.resolve({ state: 'ca', city: 'benicia' }),
        searchParams: Promise.resolve({}),
      })
    ).rejects.toThrow(
      'REDIRECT /resources?lat=38.07&lng=-122.16&distance=25&locationName=Benicia%2C+CA'
    )
  })

  it('keeps the category for a town category page', async () => {
    places.suggest.mockResolvedValue([benicia])
    await expect(
      CategoryInCityPage({
        params: Promise.resolve({ state: 'ca', city: 'benicia', category: 'id-documents' }),
        searchParams: Promise.resolve({}),
      })
    ).rejects.toThrow('categories=id-documents')
  })

  it('still returns 404 for a place that does not exist in that state', async () => {
    places.suggest.mockResolvedValue([{ ...benicia, label: 'Benicia, MN', state: 'MN' }])
    await expect(
      CityPage({
        params: Promise.resolve({ state: 'ca', city: 'benicia' }),
        searchParams: Promise.resolve({}),
      })
    ).rejects.toThrow('NOT_FOUND')
  })
})

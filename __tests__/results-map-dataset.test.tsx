import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import type { ReactElement } from 'react'
import SearchPage from '@/app/search/page'
import CityPage from '@/app/[state]/[city]/page'
import CategoryInCityPage from '@/app/[state]/[city]/category/[category]/page'
import CategoryPage from '@/app/category/[category]/page'
import { getResourcesForMap } from '@/lib/api/resources'

// B117: every results page maps all matches, not just the 20 cards on the current page.
const mapItems = [{ id: 'm1', name: 'Mapped place', latitude: 37.97, longitude: -122.03 }]
vi.mock('@/lib/api/resources', () => ({
  getResources: vi.fn(async () => ({ data: [], error: null })),
  getResourcesCount: vi.fn(async () => ({ data: 271, error: null })),
  getCategoryCounts: vi.fn(async () => ({ data: {}, error: null })),
  getResourcesForMap: vi.fn(async () => ({ data: mapItems, error: null })),
}))
const explorer = vi.fn()
vi.mock('@/components/search/ResultsExplorer', () => ({
  ResultsExplorer: (props: unknown) => {
    explorer(props)
    return null
  },
}))
vi.mock('@/components/search/SearchPageHeader', () => ({ SearchPageHeader: () => null }))
vi.mock('@/lib/api/seo-pages', () => ({
  getCityPageData: vi.fn(async () => ({ totalResources: 60, categoryCounts: {} })),
}))
vi.mock('@/components/seo/StructuredData', () => ({
  BreadcrumbList: () => null,
  CollectionPage: () => null,
  ItemList: () => null,
}))

const pages: Array<[string, () => Promise<ReactElement>]> = [
  [
    '/search',
    () =>
      SearchPage({
        searchParams: Promise.resolve({
          search: 'food',
          lat: '38.06',
          lng: '-122.16',
          distance: '25',
        }),
      }),
  ],
  [
    'city page',
    () =>
      CityPage({
        params: Promise.resolve({ state: 'ca', city: 'concord' }),
        searchParams: Promise.resolve({}),
      }),
  ],
  [
    'city category page',
    () =>
      CategoryInCityPage({
        params: Promise.resolve({ state: 'ca', city: 'concord', category: 'food' }),
        searchParams: Promise.resolve({}),
      }),
  ],
  [
    'category page',
    () =>
      CategoryPage({
        params: Promise.resolve({ category: 'food' }),
        searchParams: Promise.resolve({}),
      }),
  ],
]

describe('results pages map every match (B117)', () => {
  beforeEach(() => vi.clearAllMocks())
  it.each(pages)('%s passes the full map set with the same scope', async (_name, load) => {
    render(await load())
    expect(getResourcesForMap).toHaveBeenCalledTimes(1)
    expect(explorer).toHaveBeenCalledWith(expect.objectContaining({ mapResources: mapItems }))
  })
})

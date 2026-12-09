import { parsePageNumber } from '@/lib/utils/pagination'
import { Alert, Container, Typography } from '@mui/material'
import {
  getResources,
  getCategoryCounts,
  getResourcesCount,
  getResourcesForMap,
} from '@/lib/api/resources'
import { ResultsExplorer } from '@/components/search/ResultsExplorer'
import { SearchPageHeader } from '@/components/search/SearchPageHeader'
import { buildResourcesQueryOptions, type ResourcesPageSearchParams } from '@/app/resources/params'
import { interpretSearch } from '@/lib/utils/search-intent'
import { getCategoryLabel } from '@/lib/utils/categories'
import { createOpenGraphImage } from '@/lib/seo/open-graph'
import { buildListingMetadata } from '@/lib/seo/listing-metadata'
import type { Metadata } from 'next'

interface SearchPageProps {
  searchParams: Promise<ResourcesPageSearchParams>
}
const PAGE_SIZE = 20

export default async function SearchPage({ searchParams }: SearchPageProps) {
  const params = await searchParams
  const query = buildResourcesQueryOptions(params)
  const currentPage = parsePageNumber(params.page)
  // Map every match, not just this page's cards (B117), as /resources does.
  const [result, count, facets, map] = await Promise.all([
    getResources({ ...query, limit: PAGE_SIZE, offset: (currentPage - 1) * PAGE_SIZE }),
    getResourcesCount(query),
    getCategoryCounts({ ...query, categories: undefined }),
    getResourcesForMap(query),
  ])
  if (result.error || count.error) {
    return (
      <Container maxWidth="lg" sx={{ py: 3 }}>
        <Alert severity="error">
          <Typography fontWeight={600}>Resources could not be loaded</Typography>Please try your
          search again.
        </Alert>
      </Container>
    )
  }
  return (
    <Container maxWidth="lg" sx={{ py: { xs: 2, md: 3 } }}>
      <SearchPageHeader search={query.search} />
      <ResultsExplorer
        resources={result.data || []}
        mapResources={map.data || undefined}
        totalCount={count.data || 0}
        categoryCounts={facets.data || undefined}
        currentPage={currentPage}
        pageSize={PAGE_SIZE}
        intentLabel={interpretSearch(query.search || '').label}
      />
    </Container>
  )
}

export async function generateMetadata({ searchParams }: SearchPageProps): Promise<Metadata> {
  const params = await searchParams
  const query = buildResourcesQueryOptions(params)
  const intent = interpretSearch(query.search)
  const explicitCategory = query.categories?.length === 1 ? query.categories[0] : undefined
  const category = explicitCategory || intent.categories[0]
  const subject = explicitCategory
    ? getCategoryLabel(explicitCategory)
    : intent.label || (query.search ? `Help with “${query.search}”` : 'Find reentry help')
  const imageTitle = `${subject}${query.locationName ? ` in ${query.locationName}` : ''}`
  const title = `${imageTitle} | Reentry Map`
  const description =
    'Find employment, housing, food, healthcare, and support services. Compare resources, check service areas, and contact a provider.'
  const image = createOpenGraphImage({
    kind: 'search',
    eyebrow: query.locationName ? 'Local search results' : 'Resource search',
    title: imageTitle,
    description,
    location: query.locationName,
    category,
  })
  const listingMetadata = buildListingMetadata('/search', params, {
    curated: false,
    appliedKeys: [
      'search',
      'categories',
      'tags',
      'lat',
      'lng',
      'distance',
      'sort',
      'locationName',
      'north',
      'south',
      'east',
      'west',
      'city',
      'state',
    ],
  })
  return {
    title,
    description,
    openGraph: {
      url: listingMetadata.alternates?.canonical,
      title,
      description,
      type: 'website',
      siteName: 'Reentry Map',
      images: [image],
    },
    twitter: { card: 'summary_large_image', title, description, images: [image] },
    ...listingMetadata,
  }
}

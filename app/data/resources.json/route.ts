/**
 * GET /data/resources.json?lat=&lng=&distance=&categories=&search=&city=&state=&tags=&page=
 * The same search as /resources, as compact JSON for AI agents and other programs (I059).
 */
import { NextRequest, NextResponse } from 'next/server'
import { getResources, getResourcesCount } from '@/lib/api/resources'
import { buildResourcesQueryOptions, type ResourcesPageSearchParams } from '@/app/resources/params'
import { parsePageNumber } from '@/lib/utils/pagination'
import { buildPublicListing, PUBLIC_SITE } from '@/lib/public-data/listing'

const PAGE_SIZE = 20

export async function GET(request: NextRequest) {
  const params = Object.fromEntries(
    request.nextUrl.searchParams.entries()
  ) as ResourcesPageSearchParams
  const query = buildResourcesQueryOptions(params)
  const page = parsePageNumber(params.page)
  const [rows, count] = await Promise.all([
    getResources({ ...query, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }),
    getResourcesCount(query),
  ])
  if (rows.error || count.error) {
    return NextResponse.json({ error: 'Resources could not be loaded' }, { status: 500 })
  }
  const total = count.data || 0
  const next = new URLSearchParams(request.nextUrl.searchParams)
  next.set('page', String(page + 1))
  return NextResponse.json(
    {
      query: Object.fromEntries(request.nextUrl.searchParams.entries()),
      total,
      page,
      pageSize: PAGE_SIZE,
      results: (rows.data || []).map((resource) => {
        const listing = buildPublicListing(resource)
        return {
          id: listing.id,
          name: listing.name,
          url: listing.url,
          data: `${PUBLIC_SITE}/data/listings/${listing.id}.json`,
          primaryCategory: listing.primaryCategory,
          phone: listing.contact.phone,
          website: listing.contact.website,
          location: {
            type: listing.location.type,
            address: listing.location.address,
            city: listing.location.city,
            state: listing.location.state,
            summary: listing.location.summary,
          },
          builtForPeopleWithRecords: listing.builtForPeopleWithRecords,
        }
      }),
      next: page * PAGE_SIZE < total ? `${PUBLIC_SITE}/data/resources.json?${next}` : null,
      caveat:
        'Availability, hours and eligibility can change. Contact the organization before traveling.',
    },
    {
      headers: {
        'Cache-Control': 'public, max-age=300, s-maxage=900',
        'Access-Control-Allow-Origin': '*',
        'X-Robots-Tag': 'noindex',
      },
    }
  )
}

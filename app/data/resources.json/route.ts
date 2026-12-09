/**
 * GET /data/resources.json?near=&lat=&lng=&distance=&categories=&search=&city=&state=&tags=&page=
 * The same search as /resources, as compact JSON for AI agents and other programs (I059).
 * `near` takes a place name ("Benicia, CA", a county or a ZIP) so agents need not guess coordinates.
 */
import { NextRequest, NextResponse } from 'next/server'
import { getResources, getResourcesCount } from '@/lib/api/resources'
import { buildResourcesQueryOptions, type ResourcesPageSearchParams } from '@/app/resources/params'
import { parsePageNumber } from '@/lib/utils/pagination'
import { buildPublicListing, PUBLIC_SITE, LISTING_CAVEAT } from '@/lib/public-data/listing'
import { DEFAULT_RADIUS_MILES, resolvePlaceName } from '@/lib/public-data/place'

const PAGE_SIZE = 20
const HEADERS = {
  'Cache-Control': 'public, max-age=300, s-maxage=900',
  'Access-Control-Allow-Origin': '*',
  'X-Robots-Tag': 'noindex',
}

export async function GET(request: NextRequest) {
  const searchParams = new URLSearchParams(request.nextUrl.searchParams)
  let place: { label: string; latitude: number; longitude: number; distance: number } | null = null
  const near = searchParams.get('near')
  if (near && !searchParams.get('lat')) {
    const found = await resolvePlaceName(near)
    if (!found) {
      return NextResponse.json(
        {
          error: `Place not found: "${near}". Try "City, ST" (for example "Benicia, CA"), a county or a ZIP code.`,
        },
        { status: 400, headers: HEADERS }
      )
    }
    const distance = Number(searchParams.get('distance')) || DEFAULT_RADIUS_MILES
    place = { label: found.label, latitude: found.latitude, longitude: found.longitude, distance }
    searchParams.delete('near')
    searchParams.set('lat', String(found.latitude))
    searchParams.set('lng', String(found.longitude))
    searchParams.set('distance', String(distance))
    searchParams.set('locationName', found.label)
  }

  const params = Object.fromEntries(searchParams.entries()) as ResourcesPageSearchParams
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
  const next = new URLSearchParams(searchParams)
  next.set('page', String(page + 1))
  return NextResponse.json(
    {
      query: Object.fromEntries(request.nextUrl.searchParams.entries()),
      ...(place ? { place } : {}),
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
          hours: listing.hours,
          lastReviewed: listing.lastReviewed,
          builtForPeopleWithRecords: listing.builtForPeopleWithRecords,
        }
      }),
      next: page * PAGE_SIZE < total ? `${PUBLIC_SITE}/data/resources.json?${next}` : null,
      caveat: LISTING_CAVEAT,
    },
    { headers: HEADERS }
  )
}

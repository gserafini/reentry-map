import { NextRequest, NextResponse } from 'next/server'
import { rateLimit } from '@/lib/rate-limit'
import { getTrustedClientIP } from '@/lib/utils/client-ip'
import { RESOURCE_ID_PATTERN, renderListingMapPng } from '@/lib/seo/resource-og-map'

export const runtime = 'nodejs'

/**
 * GET /api/resources/:id/map-image
 *
 * Free static map for a listing page: OpenStreetMap tiles (seven-day tile cache) with the
 * building's pin or the matched service area. Pages add ?v=<updated_at> so a changed
 * listing gets a new image; the response itself is cached for a day.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params
  const limit = rateLimit('map-image:' + getTrustedClientIP(request.headers), 120, 60 * 1000)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Too many requests. Please try again shortly.' },
      { status: 429 }
    )
  }
  if (!RESOURCE_ID_PATTERN.test(id)) {
    return NextResponse.json({ error: 'Invalid resource id' }, { status: 400 })
  }
  try {
    const png = await renderListingMapPng(id)
    if (!png) return NextResponse.json({ error: 'No map for this listing' }, { status: 404 })
    return new NextResponse(new Uint8Array(png), {
      headers: {
        'Content-Type': 'image/png',
        'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
      },
    })
  } catch (error) {
    console.error('Listing map image failed:', error)
    return NextResponse.json({ error: 'Map image unavailable' }, { status: 500 })
  }
}

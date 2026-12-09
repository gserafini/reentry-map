import { NextRequest, NextResponse } from 'next/server'
import { suggestPlaces } from '@/lib/server/place-search'
import { placesJson, placesRateLimited } from '../_shared'

/**
 * GET /api/places/suggest?q=somer
 *
 * Free Census-backed place suggestions (states, counties, cities) for the "Where?" box.
 * Public and cacheable; no user data is stored or returned.
 */
export async function GET(request: NextRequest) {
  const limited = placesRateLimited(request)
  if (limited) return limited

  const q = request.nextUrl.searchParams.get('q')?.trim() ?? ''
  if (q.length < 2 || q.length > 80) {
    return NextResponse.json({ error: 'q must be 2 to 80 characters' }, { status: 400 })
  }

  try {
    return placesJson({ places: await suggestPlaces(q, 6) })
  } catch (error) {
    console.error('Error suggesting places:', error)
    return NextResponse.json({ error: 'Failed to search places' }, { status: 500 })
  }
}

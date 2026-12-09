import { NextRequest, NextResponse } from 'next/server'
import { parsePlaceId, resolvePlace } from '@/lib/server/place-search'
import { placesJson, placesRateLimited } from '../_shared'

/** GET /api/places/resolve?id=place:2171688 - coordinates and label for a suggested place. */
export async function GET(request: NextRequest) {
  const limited = placesRateLimited(request)
  if (limited) return limited

  const id = request.nextUrl.searchParams.get('id') ?? ''
  if (!parsePlaceId(id)) {
    return NextResponse.json({ error: 'Invalid place id' }, { status: 400 })
  }

  try {
    const place = await resolvePlace(id)
    if (!place) return NextResponse.json({ error: 'Place not found' }, { status: 404 })
    return placesJson({ place })
  } catch (error) {
    console.error('Error resolving place:', error)
    return NextResponse.json({ error: 'Failed to resolve place' }, { status: 500 })
  }
}

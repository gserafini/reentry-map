import { NextRequest, NextResponse } from 'next/server'
import { isValidLatLng, reversePlace } from '@/lib/server/place-search'
import { placesJson, placesRateLimited } from '../_shared'

function numberParam(value: string | null): number {
  return value === null || value.trim() === '' ? NaN : Number(value)
}

/** GET /api/places/reverse?lat=37.09&lng=-84.6 - the named area containing a point. */
export async function GET(request: NextRequest) {
  const limited = placesRateLimited(request)
  if (limited) return limited

  const lat = numberParam(request.nextUrl.searchParams.get('lat'))
  const lng = numberParam(request.nextUrl.searchParams.get('lng'))
  if (!isValidLatLng(lat, lng)) {
    return NextResponse.json({ error: 'lat and lng must be valid coordinates' }, { status: 400 })
  }

  try {
    return placesJson({ place: await reversePlace(lat, lng) })
  } catch (error) {
    console.error('Error reversing place:', error)
    return NextResponse.json({ error: 'Failed to look up place' }, { status: 500 })
  }
}

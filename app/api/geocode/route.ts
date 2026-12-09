import { NextRequest, NextResponse } from 'next/server'
import { rateLimit } from '@/lib/rate-limit'
import { getTrustedClientIP } from '@/lib/utils/client-ip'
import { geocodeAddressServer } from '@/lib/server/geocode'

/**
 * GET /api/geocode?address=...  Address to coordinates with the configured provider
 * (free Census Geocoder by default). Used by forms when no Google script is loaded.
 */
export async function GET(request: NextRequest) {
  const limit = rateLimit('geocode:' + getTrustedClientIP(request.headers), 30, 60 * 1000)
  if (!limit.allowed) {
    return NextResponse.json(
      { error: 'Too many requests. Please try again shortly.' },
      { status: 429 }
    )
  }
  const address = request.nextUrl.searchParams.get('address')?.trim() || ''
  if (address.length < 3 || address.length > 300) {
    return NextResponse.json({ error: 'Address must be 3 to 300 characters' }, { status: 400 })
  }
  const result = await geocodeAddressServer(address)
  if (!result) return NextResponse.json({ error: 'Address not found' }, { status: 404 })
  return NextResponse.json(result, { headers: { 'Cache-Control': 'private, max-age=3600' } })
}

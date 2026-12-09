import { NextRequest, NextResponse } from 'next/server'
import { rateLimit } from '@/lib/rate-limit'
import { getTrustedClientIP } from '@/lib/utils/client-ip'

export const PLACES_CACHE_CONTROL = 'public, max-age=86400'

/** Per-IP limit shared by the three place endpoints; a 429 response when exceeded, else null. */
export function placesRateLimited(request: NextRequest): NextResponse | null {
  const ip = getTrustedClientIP(request.headers)
  const limit = rateLimit('places:' + ip, 120, 60 * 1000)
  if (limit.allowed) return null
  return NextResponse.json(
    { error: 'Too many requests. Please try again shortly.' },
    {
      status: 429,
      headers: {
        'Retry-After': String(Math.max(1, Math.ceil((limit.resetAt - Date.now()) / 1000))),
      },
    }
  )
}

export function placesJson(body: unknown): NextResponse {
  return NextResponse.json(body, { headers: { 'Cache-Control': PLACES_CACHE_CONTROL } })
}

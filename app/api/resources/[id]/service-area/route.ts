import { NextRequest, NextResponse } from 'next/server'
import { sql } from '@/lib/db/client'
import { rateLimit } from '@/lib/rate-limit'
import { getTrustedClientIP } from '@/lib/utils/client-ip'
import { getServiceAreaBoundaries } from '@/lib/server/service-area-boundaries'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const CACHE_CONTROL = 'public, max-age=3600, stale-while-revalidate=86400'

interface ServiceAreaResourceRow {
  state: string | null
  service_area: unknown
}

/**
 * GET /api/resources/:id/service-area
 *
 * Exact Census boundaries for an active resource's service area (county, city, state
 * or multi-area region). Public and cacheable; no user data is returned.
 */
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params

  const ip = getTrustedClientIP(request.headers)
  const limit = rateLimit('service-area:' + ip, 120, 60 * 1000)
  if (!limit.allowed) {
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

  if (!UUID_PATTERN.test(id)) {
    return NextResponse.json({ error: 'Invalid resource id' }, { status: 400 })
  }

  try {
    const [resource] = await sql<ServiceAreaResourceRow[]>`
      SELECT state, service_area
      FROM resources
      WHERE id = ${id} AND status = 'active'
      LIMIT 1
    `
    if (!resource) {
      return NextResponse.json({ error: 'Resource not found' }, { status: 404 })
    }

    const boundaries = await getServiceAreaBoundaries(resource)
    return NextResponse.json(boundaries, { headers: { 'Cache-Control': CACHE_CONTROL } })
  } catch (error) {
    console.error('Error resolving service area boundaries:', error)
    return NextResponse.json({ error: 'Failed to resolve service area' }, { status: 500 })
  }
}

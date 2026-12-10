/**
 * POST /api/usage {"name": "call"}: one named tap, counted through our own Umami (F039).
 * Only the agreed tap names (TAPS) are accepted; nothing else in the body is read or forwarded.
 * Always answers 204 for an accepted name, counted or not (Do Not Track, our own servers).
 */
import { NextRequest, NextResponse } from 'next/server'
import {
  TAPS,
  languageOf,
  routeOf,
  sendUsage,
  shouldCount,
  usageConfig,
  type UsageTap,
} from '@/lib/server/usage-counts'
import { getTrustedClientIP } from '@/lib/utils/client-ip'

export async function POST(request: NextRequest) {
  let name: unknown
  try {
    name = ((await request.json()) as { name?: unknown }).name
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  if (typeof name !== 'string' || !TAPS.includes(name as UsageTap)) {
    return NextResponse.json({ error: 'Unknown tap' }, { status: 400 })
  }
  const config = usageConfig()
  const ip = getTrustedClientIP(request.headers)
  if (shouldCount(config, ip, request.headers)) {
    // The page the tap came from, as a route pattern; "/" when it cannot be told.
    let route = '/'
    try {
      const referer = new URL(request.headers.get('referer') || '')
      if (referer.host === request.nextUrl.host) route = routeOf(referer.pathname) || '/'
    } catch {
      // No or foreign referer: count against "/".
    }
    await sendUsage(config, {
      ip,
      userAgent: request.headers.get('user-agent') || '',
      hostname: request.nextUrl.hostname,
      route,
      referrer: '',
      language: languageOf(request.headers.get('accept-language')),
      name,
    })
  }
  return new NextResponse(null, { status: 204 })
}

/**
 * POST /api/usage, counted through our own Umami (F039):
 * - {"name": "call"}: one named tap; only the agreed names (TAPS).
 * - {"page": "/path?query", "referrer": "..."}: one page view reported by our own page code. Only the
 *   route pattern, a category-only search count on results pages and the referring site's name are
 *   sent on; the path, query and referring page never leave this server.
 * Nothing else in the body is read. Always answers an empty 204 once accepted, counted or not.
 */
import { NextRequest, NextResponse } from 'next/server'
import {
  TAPS,
  languageOf,
  referrerOf,
  routeOf,
  searchEvent,
  sendUsage,
  shouldCount,
  usageConfig,
  type UsageTap,
} from '@/lib/server/usage-counts'
import { getTrustedClientIP } from '@/lib/utils/client-ip'

const MAX_PAGE_LENGTH = 2048

export async function POST(request: NextRequest) {
  let body: { name?: unknown; page?: unknown; referrer?: unknown }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }
  if (body && typeof body.page === 'string' && body.name === undefined)
    return countPage(request, body)
  const name = body?.name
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

async function countPage(request: NextRequest, body: { page?: unknown; referrer?: unknown }) {
  const page = body.page as string
  if (!page.startsWith('/') || page.startsWith('//') || page.length > MAX_PAGE_LENGTH) {
    return NextResponse.json({ error: 'Invalid page' }, { status: 400 })
  }
  const url = new URL(page, request.nextUrl.origin)
  const route = routeOf(url.pathname)
  const config = usageConfig()
  const ip = getTrustedClientIP(request.headers)
  if (route && shouldCount(config, ip, request.headers)) {
    const base = {
      ip,
      userAgent: request.headers.get('user-agent') || '',
      hostname: request.nextUrl.hostname,
      route,
      language: languageOf(request.headers.get('accept-language')),
    }
    const referrer = typeof body.referrer === 'string' ? body.referrer : null
    const hits = [{ ...base, referrer: referrerOf(referrer, base.hostname) }]
    if (route === '/resources' || route === '/search') {
      const search = searchEvent(url.searchParams)
      if (search) hits.push({ ...base, referrer: '', ...search })
    }
    await Promise.all(hits.map((hit) => sendUsage(config, hit)))
  }
  return new NextResponse(null, { status: 204 })
}

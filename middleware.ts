import { NextResponse } from 'next/server'
import type { NextFetchEvent, NextRequest } from 'next/server'
import { rateLimit } from '@/lib/rate-limit'
import { getTrustedClientIP } from '@/lib/utils/client-ip'
import { getTileOrigin } from '@/lib/maps/provider-config'
import {
  isPageRequest,
  languageOf,
  referrerOf,
  routeOf,
  searchEvent,
  sendUsage,
  shouldCount,
  usageConfig,
} from '@/lib/server/usage-counts'

// Rate limit configurations per route pattern
const RATE_LIMITS: Record<string, { limit: number; windowMs: number }> = {
  // Auth endpoints - strict limits to prevent brute force
  '/api/auth/signup': { limit: 5, windowMs: 15 * 60 * 1000 }, // 5 per 15 min
  '/api/auth/otp/send': { limit: 5, windowMs: 15 * 60 * 1000 }, // 5 per 15 min
  '/api/auth/callback/': { limit: 5, windowMs: 15 * 60 * 1000 },
  '/api/auth/signin': { limit: 5, windowMs: 15 * 60 * 1000 },

  // Public write endpoints
  '/api/suggestions': { limit: 10, windowMs: 60 * 1000 }, // 10 per min
  '/api/updates': { limit: 10, windowMs: 60 * 1000 },
  '/api/reviews': { limit: 10, windowMs: 60 * 1000 },
  '/api/ratings': { limit: 20, windowMs: 60 * 1000 },
  '/api/resources/suggest-batch': { limit: 5, windowMs: 60 * 1000 },
  '/api/analytics/batch': { limit: 30, windowMs: 60 * 1000 },

  // Public GET endpoints that can trigger network or database work
  '/api/gravatar/check': { limit: 30, windowMs: 60 * 1000 },
  '/api/location/ip': { limit: 30, windowMs: 60 * 1000 },
  '/api/analytics/health': { limit: 10, windowMs: 60 * 1000 },

  // Machine-readable listings and search for AI agents (I059): generous but bounded
  '/data/': { limit: 60, windowMs: 60 * 1000 },

  // General API - generous but bounded
  '/api/': { limit: 60, windowMs: 60 * 1000 }, // 60 per min default
}

// One bucket per client across every limited API route, on top of the route's own limit.
const PER_CLIENT_LIMIT = { limit: 120, windowMs: 60 * 1000 }

const RATE_LIMIT_PATTERNS = Object.keys(RATE_LIMITS).sort((a, b) => b.length - a.length)

function findRateLimit(
  pathname: string
): { pattern: string; limit: number; windowMs: number } | null {
  // Check specific routes first (longest match wins)
  for (const pattern of RATE_LIMIT_PATTERNS) {
    if (pathname.startsWith(pattern)) {
      return { pattern, ...RATE_LIMITS[pattern] }
    }
  }
  return null
}

function rateLimitedResponse(result: { resetAt: number }, limit: number) {
  return addSecurityHeaders(
    NextResponse.json(
      { error: 'Too many requests. Please try again later.' },
      {
        status: 429,
        headers: {
          'Retry-After': String(Math.max(1, Math.ceil((result.resetAt - Date.now()) / 1000))),
          'X-RateLimit-Limit': String(limit),
          'X-RateLimit-Remaining': '0',
          'X-RateLimit-Reset': String(Math.ceil(result.resetAt / 1000)),
        },
      }
    )
  )
}

function addSecurityHeaders(response: NextResponse): NextResponse {
  // Prevent clickjacking
  response.headers.set('X-Frame-Options', 'DENY')

  // Prevent MIME type sniffing
  response.headers.set('X-Content-Type-Options', 'nosniff')

  // XSS protection (legacy browsers)
  response.headers.set('X-XSS-Protection', '1; mode=block')

  // Referrer policy - send origin for same-origin, nothing for cross-origin
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')

  // HSTS - enforce HTTPS (1 year, include subdomains)
  response.headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')

  // Permissions policy - disable unused browser features
  response.headers.set(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=(self), interest-cohort=()'
  )

  // Content Security Policy
  response.headers.set(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      // Scripts: self + Google Maps + inline for Next.js hydration
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://maps.googleapis.com https://maps.gstatic.com",
      // Styles: self + inline for MUI/Tailwind + Google Fonts
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      // Images: self + data URIs + the configured map tiles (Leaflet) + Google Maps tiles + Gravatar
      `img-src 'self' data: blob: ${getTileOrigin()} https://*.googleapis.com https://*.gstatic.com https://*.google.com https://*.gravatar.com https://www.gravatar.com`,
      // Fonts: self + Google Fonts
      "font-src 'self' https://fonts.gstatic.com",
      // Workers: Google Maps uses blob workers for WebGL
      "worker-src 'self' blob:",
      // Connect: self + Google Maps APIs + tiles + analytics
      "connect-src 'self' https://*.googleapis.com https://*.google.com https://*.gstatic.com https://maps.googleapis.com",
      // Frame: deny embedding
      "frame-ancestors 'none'",
      // Base URI restriction
      "base-uri 'self'",
      // Form action restriction
      "form-action 'self'",
    ].join('; ')
  )

  return response
}

/**
 * Anonymous usage counts (F039): a public page load or client navigation is counted as its route
 * pattern, plus a category-only search count on results pages, sent to our own Umami after the
 * response (event.waitUntil). See lib/server/usage-counts.ts for what is and is never sent.
 */
function countUsage(request: NextRequest, event: NextFetchEvent | undefined, hostname: string) {
  if (!event || !isPageRequest(request.method, request.headers as unknown as Headers)) return
  const route = routeOf(request.nextUrl.pathname)
  if (!route) return
  const config = usageConfig()
  const ip = getTrustedClientIP(request.headers as unknown as Headers)
  if (!shouldCount(config, ip, request.headers as unknown as Headers)) return
  const base = {
    ip,
    userAgent: request.headers.get('user-agent') || '',
    hostname: hostname || request.nextUrl.hostname,
    route,
    language: languageOf(request.headers.get('accept-language')),
  }
  const hits = [{ ...base, referrer: referrerOf(request.headers.get('referer'), base.hostname) }]
  if (route === '/resources' || route === '/search') {
    const search = searchEvent(request.nextUrl.searchParams)
    if (search) hits.push({ ...base, referrer: '', ...search })
  }
  event.waitUntil(Promise.all(hits.map((hit) => sendUsage(config, hit))))
}

export function middleware(request: NextRequest, event?: NextFetchEvent) {
  const { pathname } = request.nextUrl

  // Apache preserves the public Host header, so use it (or the request URL
  // when running directly) and never let an arbitrary X-Forwarded-Host choose
  // the redirect destination. The SSL vhost overwrites X-HTTPS with "1".
  const requestHost = request.headers.get('host') || request.nextUrl.host
  let hostname = ''
  let port = ''
  try {
    const parsedHost = new URL(`http://${requestHost}`)
    hostname = parsedHost.hostname.toLowerCase()
    port = parsedHost.port
  } catch {
    // Invalid or unrecognized Host values are left to the normal app path.
  }

  const isProductionHost =
    ['reentrymap.org', 'www.reentrymap.org', 'reentrymap.com', 'www.reentrymap.com'].includes(
      hostname
    ) &&
    (port === '' || port === '443')
  const isCanonicalHost = hostname === 'reentrymap.org'
  // Apache overwrites X-HTTPS at the TLS boundary; request URL/proxy protocol
  // headers can otherwise be influenced by the client.
  const isSecureRequest = request.headers.get('x-https') === '1'

  // The WordPress-era /home is still listed by search engines (Brave, Nov 2026):
  // send it to the home page in the same single permanent hop.
  const isLegacyHome = pathname === '/home' || pathname === '/home/'

  if (isProductionHost && (!isCanonicalHost || !isSecureRequest || isLegacyHome)) {
    const canonicalUrl = new URL(request.nextUrl)
    canonicalUrl.protocol = 'https:'
    canonicalUrl.host = 'reentrymap.org'
    canonicalUrl.port = ''
    if (isLegacyHome) canonicalUrl.pathname = '/'
    return addSecurityHeaders(NextResponse.redirect(canonicalUrl, 308))
  }

  // Staging and direct local runs: stay on the public Host, never Next's
  // internal proxy port; unrecognized hosts are not redirected.
  if (isLegacyHome && ['staging.reentrymap.org', 'localhost', '127.0.0.1'].includes(hostname)) {
    // The staging vhost is HTTPS-only but does not set the TLS marker.
    const scheme = isSecureRequest || hostname === 'staging.reentrymap.org' ? 'https' : 'http'
    const homeUrl = new URL(`${scheme}://${requestHost}/`)
    homeUrl.search = request.nextUrl.search
    return addSecurityHeaders(NextResponse.redirect(homeUrl, 308))
  }

  // Limit mutating API calls generally, plus selected GET routes that perform
  // database or outbound network work.
  const isApiRoute = pathname.startsWith('/api/')
  const isMutatingMethod = ['POST', 'PUT', 'DELETE', 'PATCH'].includes(request.method)
  const isExpensiveGet =
    request.method === 'GET' &&
    ['/api/gravatar/check', '/api/location/ip', '/api/analytics/health'].some(
      (route) => pathname === route || pathname.startsWith(`${route}/`)
    )
  const isAuthCallback = pathname.startsWith('/api/auth/callback/')
  // Machine-readable listings and search (I059): programs call these in loops.
  const isDataRoute = pathname.startsWith('/data/')

  if ((isApiRoute && (isMutatingMethod || isExpensiveGet || isAuthCallback)) || isDataRoute) {
    const config = findRateLimit(pathname)
    if (config) {
      const ip = getTrustedClientIP(request.headers)
      // Key on the matched route pattern, never the raw path: invented sub-paths
      // would otherwise each get a fresh counter (B095).
      const result = rateLimit(`${ip}:${config.pattern}`, config.limit, config.windowMs)
      if (!result.allowed) return rateLimitedResponse(result, config.limit)

      const perClient = rateLimit(`${ip}:*`, PER_CLIENT_LIMIT.limit, PER_CLIENT_LIMIT.windowMs)
      if (!perClient.allowed) return rateLimitedResponse(perClient, PER_CLIENT_LIMIT.limit)
    }
  }

  countUsage(request, event, hostname)

  // Add security headers to all responses
  const response = NextResponse.next()
  return addSecurityHeaders(response)
}

export const config = {
  matcher: [
    // Match all routes except static files and _next internals
    '/((?!_next/static|_next/image|favicon.ico|icons/|sw.js|workbox-|manifest.json).*)',
  ],
}

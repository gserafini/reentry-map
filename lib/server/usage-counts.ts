/**
 * Usage counts for reentrymap.org through our own Umami on this server (F039; shared with
 * ReentryCoach, reentry_app F192). Counts how the site is used, never who uses it:
 *
 * - which kind of page opened, as a route pattern ("/ca/[city]/[listing]"): the state and the
 *   public category stay, cities, listings, IDs and query strings never leave;
 * - searches by category and kind of place ("nearby", "city", "state", "map area"), never the
 *   typed words, the place name or coordinates;
 * - a few named taps (TAPS), never words;
 * - the browser kind and language the browser already sends, and the referring site's name only.
 *
 * Never sent: the internet address. Umami gets a stand-in inside 127/8 made from the address and the
 * UTC day with a key only this site has, so a phone cannot be linked from one day to the next and
 * Umami looks up no place. Nothing at all for staff pages, our own server (journey tests, checks)
 * or a browser that asks not to be tracked (Do Not Track or Global Privacy Control). If Umami is
 * down, nothing breaks: the count is lost. Our own page code reports page views and taps to our own
 * /api/usage (so scrapers that never run the page are not counted); only this server talks to Umami.
 */
import { CATEGORIES } from '@/lib/utils/categories'

export const TAPS = [
  'call',
  'directions',
  'website',
  'map',
  'save',
  'report-problem',
  'filters',
] as const
export type UsageTap = (typeof TAPS)[number]

export interface UsageConfig {
  url: string
  websiteId: string
  key: string
  skip: string[]
}

/** Our own servers: the journey suite, nightly checks and internal fetches never count. */
const DEFAULT_SKIP = ['127.0.0.1', '::1', '181.214.133.151', '181.214.133.152', '181.214.133.153']

export function usageConfig(env: Record<string, string | undefined> = process.env): UsageConfig {
  return {
    url: env.USAGE_STATS_URL || 'http://127.0.0.1:3271/stats/api/send',
    websiteId: env.USAGE_WEBSITE_ID || '',
    key: env.USAGE_STAND_IN_KEY || '',
    skip: env.USAGE_SKIP_ADDRESSES
      ? env.USAGE_SKIP_ADDRESSES.split(',')
          .map((a) => a.trim())
          .filter(Boolean)
      : DEFAULT_SKIP,
  }
}

const CATEGORY_KEYS: Set<string> = new Set(CATEGORIES.map((c) => c.value))
const STATIC_PAGES = new Set([
  '/resources',
  '/search',
  '/favorites',
  '/offline',
  '/about',
  '/methodology',
  '/suggest-resource',
  '/my-suggestions',
  '/profile',
  '/auth/login',
  '/auth/sign-up',
])
const NOT_PAGES = /^\/(api|admin|data|_next|auth\/error)(\/|$)|\.[a-z0-9]+$/i

/** The route pattern for a public page, or null for anything that is not a visitor page. */
export function routeOf(pathname: string): string | null {
  const path = pathname.replace(/\/+$/, '') || '/'
  if (path === '/') return '/'
  if (NOT_PAGES.test(path)) return null
  if (STATIC_PAGES.has(path)) return path
  const parts = path.split('/').slice(1)
  const category = (value: string) => (CATEGORY_KEYS.has(value) ? value : '[category]')
  if (parts[0] === 'r' && parts.length === 2) return '/r/[id]'
  if (parts[0] === 'category' && parts.length === 2) return `/category/${category(parts[1])}`
  if (parts[0] === 'search' && parts.length === 2) return '/search/[slug]'
  if (parts[0] === 'resources') return '/resources/[...segments]'
  if (parts[0] === 'tag') return '/tag/[tag]'
  if (!/^[a-z]{2}$/.test(parts[0])) return null
  const state = parts[0]
  if (parts.length === 1) return `/${state}`
  if (parts.length === 2) return `/${state}/[city]`
  if (parts.length === 3) return `/${state}/[city]/[listing]`
  if (parts.length === 4 && parts[2] === 'category')
    return `/${state}/[city]/category/${category(parts[3])}`
  if (parts.length === 4 && parts[2] === 'tag') return `/${state}/[city]/tag/[tag]`
  return null
}

/** A full page load or a client-side navigation; never a prefetch, asset or HEAD. */
export function isPageRequest(method: string, headers: Headers): boolean {
  if (method !== 'GET') return false
  if (headers.get('next-router-prefetch') || headers.get('purpose') === 'prefetch') return false
  if (headers.get('sec-purpose')?.includes('prefetch')) return false
  if (headers.get('rsc') === '1') return true
  return headers.get('sec-fetch-dest') === 'document'
}

export function shouldCount(config: UsageConfig, ip: string, headers: Headers): boolean {
  return (
    Boolean(config.websiteId && config.key) &&
    ip !== 'unknown' &&
    !config.skip.includes(ip) &&
    headers.get('dnt') !== '1' &&
    headers.get('sec-gpc') !== '1'
  )
}

/** Only another site, and only its name: never a path or a search. */
export function referrerOf(referer: string | null, ownHost: string): string {
  if (!referer) return ''
  try {
    const url = new URL(referer)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
    const host = url.hostname.toLowerCase()
    if (
      host === ownHost.toLowerCase() ||
      host.endsWith('.reentrymap.org') ||
      host === 'reentrymap.org'
    )
      return ''
    return `${url.protocol}//${host}`
  } catch {
    return ''
  }
}

export function languageOf(acceptLanguage: string | null): string {
  const first = (acceptLanguage || '').split(',')[0].split(';')[0].trim()
  return /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(first) ? first : ''
}

/** A results-page search: its category and the kind of place, never the words or the place. */
export function searchEvent(
  params: URLSearchParams
): { name: 'search'; data: { category: string; place: string } } | null {
  const categories = (params.get('categories') || '')
    .split(',')
    .map((c) => c.trim())
    .filter((c) => CATEGORY_KEYS.has(c))
  const place =
    params.get('lat') && params.get('lng')
      ? 'nearby'
      : params.get('north') && params.get('south')
        ? 'map area'
        : params.get('city')
          ? 'city'
          : params.get('state')
            ? 'state'
            : 'none'
  if (!categories.length && !params.get('search') && place === 'none') return null
  return {
    name: 'search',
    data: {
      category:
        categories.length === 0 ? 'none' : categories.length === 1 ? categories[0] : 'multiple',
      place,
    },
  }
}

/** 127.x.y.z from the address and the UTC day, keyed with a key only this site has. */
export async function standIn(ip: string, key: string, now = new Date()): Promise<string> {
  const enc = new TextEncoder()
  const hmac = async (k: Uint8Array<ArrayBuffer>, msg: string) => {
    const cryptoKey = await crypto.subtle.importKey(
      'raw',
      k,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    )
    return new Uint8Array(await crypto.subtle.sign('HMAC', cryptoKey, enc.encode(msg)))
  }
  const derived = await hmac(enc.encode(key), 'usage-counts stand-in')
  const bytes = await hmac(derived, `${now.toISOString().slice(0, 10)}|${ip}`)
  return `127.${bytes[0]}.${bytes[1]}.${bytes[2]}`
}

export interface UsageHit {
  ip: string
  userAgent: string
  hostname: string
  route: string
  referrer: string
  language: string
  name?: string
  data?: Record<string, string>
}

export async function buildSend(config: UsageConfig, hit: UsageHit) {
  const payload: Record<string, unknown> = {
    website: config.websiteId,
    hostname: hit.hostname,
    url: hit.route,
    referrer: hit.referrer,
    language: hit.language,
    screen: '',
  }
  if (hit.name) payload.name = hit.name
  if (hit.data) payload.data = hit.data
  return {
    url: config.url,
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': hit.userAgent,
      'X-Forwarded-For': await standIn(hit.ip, config.key),
    } as Record<string, string>,
    body: JSON.stringify({ type: 'event', payload }),
  }
}

/**
 * Fire one count; any failure is swallowed (a lost count never breaks a page). Umami's reply is
 * never read or passed on: its cache token also works as a share token (GHSA-3xx8-742v-m4mq).
 */
export async function sendUsage(config: UsageConfig, hit: UsageHit): Promise<void> {
  try {
    const req = await buildSend(config, hit)
    await fetch(req.url, {
      method: 'POST',
      headers: req.headers,
      body: req.body,
      signal: AbortSignal.timeout(2000),
    })
  } catch {
    // Umami down or slow: the count is lost, nothing else happens.
  }
}

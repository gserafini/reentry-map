/**
 * Browser side of our anonymous usage counts (F039): named taps (Call, Directions, ...) and page
 * views, sent only to our own site (/api/usage), which turns them into anonymous counts. No
 * third-party script. Page views come from the browser so that scrapers that fetch pages without
 * running them are not counted (as with Google Analytics). Honors Do Not Track and Global Privacy
 * Control, and counts nothing from automated browsers (navigator.webdriver).
 */
import type { UsageTap } from '@/lib/server/usage-counts'

type PrivacyNavigator = Navigator & { globalPrivacyControl?: boolean }

function mayCount(nav: PrivacyNavigator): boolean {
  return !(nav.doNotTrack === '1' || nav.globalPrivacyControl === true || nav.webdriver === true)
}

function send(nav: PrivacyNavigator, data: Record<string, string>): void {
  try {
    const body = new Blob([JSON.stringify(data)], { type: 'application/json' })
    if (typeof nav.sendBeacon === 'function' && nav.sendBeacon('/api/usage', body)) return
    void fetch('/api/usage', { method: 'POST', body, keepalive: true }).catch(() => undefined)
  } catch {
    // A lost count never matters to the visitor.
  }
}

export function countTap(name: UsageTap): void {
  if (typeof navigator === 'undefined') return
  const nav = navigator as PrivacyNavigator
  if (!mayCount(nav)) return
  send(nav, { name })
}

/** One page view: the page (path and query, read only by our server) and, on arrival, the referring page. */
export function countPageView(page: string, referrer: string): void {
  if (typeof navigator === 'undefined') return
  const nav = navigator as PrivacyNavigator
  if (!mayCount(nav)) return
  send(nav, { page, referrer })
}

/** Browser-storage keys the retired opt-in tracker (removed 2026-12-09) left behind. */
const OLD_LOCAL_KEYS = [
  'analytics_enabled',
  'analytics_anonymous_id',
  'analytics_user_id',
  'analytics_user_role',
]
const OLD_SESSION_KEYS = ['analytics_session_id', 'reentry-search-journey']

/** Remove the old tracker's keys from visitors who once opted in. Safe when storage is blocked. */
export function retireOldAnalyticsStorage(): void {
  for (const [kind, keys] of [
    ['localStorage', OLD_LOCAL_KEYS],
    ['sessionStorage', OLD_SESSION_KEYS],
  ] as const) {
    try {
      const store = window[kind]
      for (const key of keys) store.removeItem(key)
    } catch {
      // Storage may be unavailable; nothing to clear then.
    }
  }
}

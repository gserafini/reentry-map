/**
 * Count one named tap (Call, Directions, ...) through our own site (F039). Sends only the name;
 * the server turns it into an anonymous count. Honors Do Not Track and Global Privacy Control.
 */
import type { UsageTap } from '@/lib/server/usage-counts'

export function countTap(name: UsageTap): void {
  if (typeof navigator === 'undefined') return
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean }
  if (nav.doNotTrack === '1' || nav.globalPrivacyControl === true) return
  try {
    const body = new Blob([JSON.stringify({ name })], { type: 'application/json' })
    if (typeof nav.sendBeacon === 'function' && nav.sendBeacon('/api/usage', body)) return
    void fetch('/api/usage', { method: 'POST', body, keepalive: true }).catch(() => undefined)
  } catch {
    // A lost count never matters to the visitor.
  }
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

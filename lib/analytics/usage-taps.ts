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

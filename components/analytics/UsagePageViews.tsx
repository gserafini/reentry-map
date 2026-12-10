'use client'

import { useEffect, useRef } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { countPageView } from '@/lib/analytics/usage-taps'

/** Wait for the address to settle, so a page that rewrites its own address on load counts once. */
const SETTLE_MS = 500

/**
 * Reports each page view to our own anonymous usage counts (F039), from the browser: scrapers that
 * fetch pages without running them are not counted. The referring page is sent on arrival only.
 */
export function UsagePageViews() {
  const pathname = usePathname()
  const query = useSearchParams()?.toString() ?? ''
  const arrived = useRef(false)
  useEffect(() => {
    const timer = setTimeout(() => {
      countPageView(
        query ? `${pathname}?${query}` : pathname,
        arrived.current ? '' : document.referrer
      )
      arrived.current = true
    }, SETTLE_MS)
    return () => clearTimeout(timer)
  }, [pathname, query])
  return null
}

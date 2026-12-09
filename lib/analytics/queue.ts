/**
 * Analytics Queue - Zero-impact async event tracking
 *
 * Performance guarantees:
 * - track() call: <1ms (just array push)
 * - Flush: Non-blocking (requestIdleCallback or setTimeout)
 * - API call: Fire-and-forget (sendBeacon or fetch with keepalive)
 *
 * Usage:
 *   import { analytics } from '@/lib/analytics/queue'
 *   analytics.track('button_click', { button_id: 'submit' })
 */

// Event property types for type safety
interface AnalyticsProperties {
  // Page view properties
  page_title?: string
  load_time_ms?: number

  // Search properties
  query?: string
  filters?: Record<string, string | number | boolean>
  results_count?: number

  // Resource properties
  resource_id?: string
  source?: 'search' | 'map' | 'category' | 'favorite' | 'direct'
  action?: 'call' | 'directions' | 'website' | 'favorite_add' | 'favorite_remove'

  // Map properties
  center_lat?: number
  center_lng?: number
  zoom_level?: number
  visible_markers?: number

  // Feature properties
  event_type?: string

  // Performance properties
  metric_name?: string
  metric_value?: number

  // Error properties
  error_message?: string
  error_stack?: string

  // Generic metadata
  [key: string]: string | number | boolean | Record<string, unknown> | undefined
}

interface AnalyticsEvent {
  event: string
  properties?: AnalyticsProperties
  timestamp?: string
  client_timestamp?: number
  session_id?: string
  user_id?: string | null
  anonymous_id?: string
  is_admin?: boolean
  page_path?: string
  referrer?: string
  viewport?: {
    width: number
    height: number
  }
  device?: {
    type: string
    browser: string
    os: string
  }
}

class AnalyticsQueue {
  private queue: AnalyticsEvent[] = []
  private isFlushing = false
  private maxBatchSize = 50
  private flushInterval = 5000 // 5 seconds
  private flushTimer: ReturnType<typeof setTimeout> | null = null
  private enabled = true // Can be toggled at runtime

  constructor() {
    if (typeof window === 'undefined') return // Server-side guard

    // Check the visitor's explicit consent and browser privacy preferences
    this.enabled = this.isEnabled()

    // Automatically flush periodically (only if enabled)
    if (this.enabled) {
      this.flushTimer = setInterval(() => this.flush(), this.flushInterval)
    }

    // Flush on page unload
    window.addEventListener('beforeunload', () => this.flushSync())
    window.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        this.flushSync()
      }
    })
  }

  /**
   * Check if analytics is enabled
   * Requires explicit opt-in; browser privacy signals always take precedence.
   */
  private isEnabled(): boolean {
    if (typeof window === 'undefined') return false
    if (
      navigator.doNotTrack === '1' ||
      (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl
    )
      return false

    // A stored choice is required before collecting usage events.
    let localStorageOverride: string | null
    try {
      localStorageOverride = localStorage.getItem('analytics_enabled')
    } catch {
      return false
    }
    if (localStorageOverride !== null) {
      return localStorageOverride === 'true'
    }

    // No recorded choice means no analytics.
    return false
  }

  /**
   * Check or update the visitor's analytics choice.
   */
  public isTrackingEnabled(): boolean {
    return this.enabled && this.isEnabled()
  }

  public enable(): void {
    this.enabled = true
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('analytics_enabled', 'true')
      } catch {
        this.enabled = false
        return
      }
    }

    // Start flush timer if not already running
    if (!this.flushTimer && typeof window !== 'undefined') {
      this.flushTimer = setInterval(() => this.flush(), this.flushInterval)
    }
  }

  /**
   * Withdraw consent and discard unsent events.
   */
  public disable(): void {
    this.enabled = false
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem('analytics_enabled', 'false')
        sessionStorage.removeItem('reentry-search-journey')
      } catch {
        /* Storage may be unavailable. */
      }
    }

    // Clear queue
    this.queue = []

    // Stop flush timer
    if (this.flushTimer) {
      clearInterval(this.flushTimer)
      this.flushTimer = null
    }
  }

  /**
   * Track event - returns IMMEDIATELY (<1ms)
   * Queues event for async processing
   */
  track(event: string, properties?: AnalyticsProperties): void {
    if (typeof window === 'undefined') return // Server-side guard
    if (!this.isTrackingEnabled()) return // Respect consent and browser privacy preferences

    // Add to queue synchronously (just array push, <1ms)
    this.queue.push({
      event,
      properties:
        event === 'page_view' &&
        /^\/(search|resources|category)(\/|$)/.test(window.location.pathname)
          ? { ...properties, page_title: 'Resource search' }
          : properties,
      client_timestamp: Date.now(),
      timestamp: new Date().toISOString(),
      session_id: this.getSessionId(),
      anonymous_id: this.getAnonymousId(),
      user_id: this.getUserId(),
      is_admin: this.isAdminUser(), // Mark admin users
      page_path: window.location.pathname,
      referrer: sanitizedReferrer(document.referrer),
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
      },
      device: this.getDeviceInfo(),
    })

    // If queue is getting large, flush async
    if (this.queue.length >= this.maxBatchSize) {
      this.scheduleFlush()
    }
  }

  /**
   * Schedule async flush (non-blocking)
   * Uses requestIdleCallback for truly idle-time processing
   */
  private scheduleFlush(): void {
    if (this.isFlushing) return

    // Use requestIdleCallback if available (runs only when browser is idle)
    if ('requestIdleCallback' in window) {
      requestIdleCallback(() => this.flush(), { timeout: 2000 })
    } else {
      // Fallback: setTimeout (still non-blocking)
      setTimeout(() => this.flush(), 100)
    }
  }

  /**
   * Flush queue to server asynchronously
   */
  private async flush(): Promise<void> {
    if (this.queue.length === 0 || this.isFlushing) return

    this.isFlushing = true
    const batch = this.queue.splice(0, this.maxBatchSize)

    try {
      // Use sendBeacon for fire-and-forget (doesn't block, survives navigation)
      if ('sendBeacon' in navigator) {
        const blob = new Blob([JSON.stringify(batch)], {
          type: 'application/json',
        })
        const success = navigator.sendBeacon('/api/analytics/batch', blob)

        if (!success) {
          // Beacon failed (payload too large?), fallback to fetch
          await this.fetchFallback(batch)
        }
      } else {
        await this.fetchFallback(batch)
      }
    } catch (error) {
      // Silent failure - never let analytics break the app
      // Only log in development to avoid console noise in production
      if (typeof window !== 'undefined' && window.location.hostname === 'localhost') {
        console.debug('Analytics flush failed:', error)
      }
    } finally {
      this.isFlushing = false

      // If more events queued while we were flushing, schedule another flush
      if (this.queue.length > 0) {
        this.scheduleFlush()
      }
    }
  }

  /**
   * Fetch fallback (with keepalive for page navigation)
   */
  private async fetchFallback(batch: AnalyticsEvent[]): Promise<void> {
    await fetch('/api/analytics/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(batch),
      keepalive: true, // Survives page navigation
    })
  }

  /**
   * Synchronous flush (for page unload)
   */
  private flushSync(): void {
    if (this.queue.length === 0) return

    // Use sendBeacon for synchronous unload, in batches the server accepts (B099).
    if (!('sendBeacon' in navigator)) {
      this.queue.splice(0)
      return
    }
    while (this.queue.length > 0) {
      const batch = this.queue.splice(0, this.maxBatchSize)
      const blob = new Blob([JSON.stringify(batch)], {
        type: 'application/json',
      })
      navigator.sendBeacon('/api/analytics/batch', blob)
    }
  }

  /**
   * Get or create session ID (lasts until browser close)
   */
  private getSessionId(): string {
    if (typeof window === 'undefined') return ''

    let sessionId = sessionStorage.getItem('analytics_session_id')
    if (!sessionId) {
      sessionId = this.generateId()
      sessionStorage.setItem('analytics_session_id', sessionId)
    }
    return sessionId
  }

  /**
   * Get or create anonymous ID (persists across sessions)
   */
  private getAnonymousId(): string {
    if (typeof window === 'undefined') return ''

    let anonymousId = localStorage.getItem('analytics_anonymous_id')
    if (!anonymousId) {
      anonymousId = this.generateId()
      localStorage.setItem('analytics_anonymous_id', anonymousId)
    }
    return anonymousId
  }

  /**
   * Get authenticated user ID if logged in
   */
  private getUserId(): string | null {
    // This will be set by the app when user signs in
    if (typeof window === 'undefined') return null
    return localStorage.getItem('analytics_user_id')
  }

  /**
   * Check if current user is an admin
   * Admin events are excluded from public analytics
   */
  private isAdminUser(): boolean {
    if (typeof window === 'undefined') return false
    return localStorage.getItem('analytics_user_role') === 'admin'
  }

  /**
   * Get device information
   */
  private getDeviceInfo(): { type: string; browser: string; os: string } {
    if (typeof window === 'undefined') {
      return { type: 'unknown', browser: 'unknown', os: 'unknown' }
    }

    const ua = navigator.userAgent
    const width = window.innerWidth

    // Device type
    let type = 'desktop'
    if (width < 768) type = 'mobile'
    else if (width < 1024) type = 'tablet'

    // Browser
    let browser = 'unknown'
    if (ua.includes('Chrome')) browser = 'chrome'
    else if (ua.includes('Safari')) browser = 'safari'
    else if (ua.includes('Firefox')) browser = 'firefox'
    else if (ua.includes('Edge')) browser = 'edge'

    // OS
    let os = 'unknown'
    if (ua.includes('Win')) os = 'windows'
    else if (ua.includes('Mac')) os = 'macos'
    else if (ua.includes('Linux')) os = 'linux'
    else if (ua.includes('Android')) os = 'android'
    else if (ua.includes('iOS') || ua.includes('iPhone') || ua.includes('iPad')) os = 'ios'

    return { type, browser, os }
  }

  /**
   * Generate unique ID
   */
  private generateId(): string {
    return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`
  }

  /**
   * Cleanup (for testing)
   */
  destroy(): void {
    if (this.flushTimer) {
      clearInterval(this.flushTimer)
    }
  }
}

function sanitizedReferrer(referrer: string): string | undefined {
  if (!referrer) return undefined
  try {
    const url = new URL(referrer)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : undefined
  } catch {
    return undefined
  }
}

// Singleton instance
export const analytics = new AnalyticsQueue()

// Convenience function
export function track(eventName: string, properties?: AnalyticsProperties): void {
  analytics.track(eventName, properties)
}

// Export types for use in other files
export type { AnalyticsProperties, AnalyticsEvent }

// Set user ID when user signs in
export function identifyUser(userId: string): void {
  if (typeof window !== 'undefined') {
    localStorage.setItem('analytics_user_id', userId)
  }
}

// Clear user ID when user signs out
export function clearUser(): void {
  if (typeof window !== 'undefined') {
    localStorage.removeItem('analytics_user_id')
  }
}

// Enable analytics (for testing)
export function enableAnalytics(): void {
  analytics.enable()
}

// Disable analytics (for testing)
export function disableAnalytics(): void {
  analytics.disable()
}

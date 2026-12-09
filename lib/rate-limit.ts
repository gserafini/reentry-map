/**
 * Simple in-memory rate limiter for API routes.
 * Uses a sliding window approach with automatic cleanup.
 */

interface RateLimitEntry {
  count: number
  resetAt: number
}

const store = new Map<string, RateLimitEntry>()
const MAX_ENTRIES = 10_000

// Clean up expired entries every 5 minutes
const CLEANUP_INTERVAL = 5 * 60 * 1000
let lastCleanup = Date.now()

function cleanup() {
  const now = Date.now()
  if (now - lastCleanup < CLEANUP_INTERVAL) return
  lastCleanup = now
  for (const [key, entry] of store) {
    if (now > entry.resetAt) {
      store.delete(key)
    }
  }
}

/**
 * Make room for a new key without refusing it: drop expired entries, then the
 * entry closest to expiry. Refusing new keys when full let one client lock out
 * everyone (B095); keys are bounded per client by the caller.
 */
function evictForNewKey(now: number) {
  for (const [storedKey, storedEntry] of store) {
    if (now > storedEntry.resetAt) store.delete(storedKey)
  }
  if (store.size < MAX_ENTRIES) return
  let soonestKey: string | null = null
  let soonestReset = Infinity
  for (const [storedKey, storedEntry] of store) {
    if (storedEntry.resetAt < soonestReset) {
      soonestReset = storedEntry.resetAt
      soonestKey = storedKey
    }
  }
  if (soonestKey !== null) store.delete(soonestKey)
}

/** Number of tracked keys (for tests and diagnostics). */
export function rateLimitStoreSize(): number {
  return store.size
}

export interface RateLimitResult {
  allowed: boolean
  remaining: number
  resetAt: number
}

/**
 * Check if a request is within rate limits.
 * @param key - Unique identifier (e.g., IP address or IP+path)
 * @param limit - Maximum requests per window
 * @param windowMs - Time window in milliseconds
 */
export function rateLimit(key: string, limit: number, windowMs: number): RateLimitResult {
  cleanup()

  const now = Date.now()
  const entry = store.get(key)

  if (!entry || now > entry.resetAt) {
    if (!entry && store.size >= MAX_ENTRIES) evictForNewKey(now)
    store.set(key, { count: 1, resetAt: now + windowMs })
    return { allowed: true, remaining: limit - 1, resetAt: now + windowMs }
  }

  entry.count++
  if (entry.count > limit) {
    return { allowed: false, remaining: 0, resetAt: entry.resetAt }
  }

  return { allowed: true, remaining: limit - entry.count, resetAt: entry.resetAt }
}

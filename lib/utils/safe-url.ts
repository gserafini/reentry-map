const MAX_URL_LENGTH = 2000

/**
 * Returns the trimmed URL only when it is an absolute http(s) URL, otherwise null.
 * Use before storing or rendering user-supplied links as an href.
 */
export function safeHttpUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return null
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (!url.hostname) return null
    return trimmed
  } catch {
    return null
  }
}

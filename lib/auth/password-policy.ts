import { createHash } from 'node:crypto'

/** Minimum password length for new and changed passwords (B104). */
export const PASSWORD_MIN_LENGTH = 12
/** bcrypt ignores everything after 72 bytes; refuse longer passwords instead. */
export const PASSWORD_MAX_BYTES = 72

/**
 * True when the password appears in the Have I Been Pwned breach corpus. Only the
 * first five characters of its SHA-1 hash leave the server (k-anonymity range API).
 * Returns false if the service cannot be reached, so sign-up never depends on it.
 */
async function isBreachedPassword(password: string): Promise<boolean> {
  const sha1 = createHash('sha1').update(password).digest('hex').toUpperCase()
  const prefix = sha1.slice(0, 5)
  const suffix = sha1.slice(5)
  try {
    const response = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: { 'Add-Padding': 'true', 'User-Agent': 'ReentryMap/1.0 (+https://reentrymap.org)' },
      signal: AbortSignal.timeout(2500),
    })
    if (!response.ok) return false
    const body = await response.text()
    return body.split(/\r?\n/).some((line) => {
      const [hashSuffix, count] = line.trim().split(':')
      return hashSuffix === suffix && Number(count) > 0
    })
  } catch {
    return false
  }
}

/** Returns a message for the person choosing the password, or null when it is acceptable. */
export async function checkPassword(password: string): Promise<string | null> {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Password must be at least ${PASSWORD_MIN_LENGTH} characters`
  }
  if (Buffer.byteLength(password, 'utf8') > PASSWORD_MAX_BYTES) {
    return 'Password is too long. Please use 72 or fewer letters and numbers.'
  }
  if (await isBreachedPassword(password)) {
    return 'This password has appeared in a data breach. Please choose a different one.'
  }
  return null
}

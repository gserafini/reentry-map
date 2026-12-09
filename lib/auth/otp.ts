import { createHmac, timingSafeEqual } from 'node:crypto'

/** Wrong guesses allowed per code before it is burned (B097). */
export const OTP_MAX_ATTEMPTS = 5
/** Codes one phone can request per rolling 24 hours (B097). */
export const OTP_DAILY_SENDS_PER_PHONE = 5
/** Codes the whole site can send per rolling 24 hours: an SMS spend ceiling (B102). */
export const OTP_DAILY_SENDS_GLOBAL = 200

function otpSecret(): string {
  const secret =
    process.env.OTP_HASH_SECRET || process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET
  if (!secret) throw new Error('Set NEXTAUTH_SECRET (or OTP_HASH_SECRET) to hash phone codes')
  return secret
}

/** Keyed hash of a phone code; the code itself is never stored (B103). */
export function hashOtp(normalizedPhone: string, code: string): string {
  return createHmac('sha256', otpSecret()).update(`${normalizedPhone}:${code}`).digest('hex')
}

/** Constant-time comparison of a submitted code against a stored hash. */
export function otpMatches(
  normalizedPhone: string,
  code: string,
  storedHash: string | null | undefined
): boolean {
  if (!storedHash || !/^[0-9a-f]{64}$/.test(storedHash)) return false
  const expected = Buffer.from(hashOtp(normalizedPhone, code), 'hex')
  return timingSafeEqual(expected, Buffer.from(storedHash, 'hex'))
}

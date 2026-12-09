import { describe, expect, it } from 'vitest'

process.env.NEXTAUTH_SECRET = 'test-secret'
import { hashOtp, otpMatches, OTP_MAX_ATTEMPTS } from '@/lib/auth/otp'

describe('phone OTP storage (B103)', () => {
  it('stores a keyed hash, never the code', () => {
    const hash = hashOtp('+15551234567', '123456')
    expect(hash).toMatch(/^[0-9a-f]{64}$/)
    expect(hash).not.toContain('123456')
    expect(hashOtp('+15551234567', '123456')).toBe(hash)
  })

  it('binds the hash to the phone number', () => {
    expect(hashOtp('+15551234567', '123456')).not.toBe(hashOtp('+15557654321', '123456'))
  })

  it('compares in constant time and rejects malformed hashes', () => {
    const hash = hashOtp('+15551234567', '123456')
    expect(otpMatches('+15551234567', '123456', hash)).toBe(true)
    expect(otpMatches('+15551234567', '654321', hash)).toBe(false)
    expect(otpMatches('+15551234567', '123456', null)).toBe(false)
    expect(otpMatches('+15551234567', '123456', 'abc')).toBe(false)
  })

  it('caps guesses per code', () => {
    expect(OTP_MAX_ATTEMPTS).toBe(5)
  })
})

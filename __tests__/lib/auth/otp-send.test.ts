// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  random: vi.fn(() => 456789),
  smsEnabled: vi.fn(),
}))
vi.mock('pg', () => ({
  Pool: class {
    query = mocks.query
  },
}))
vi.mock('node:crypto', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:crypto')>()),
  randomInt: mocks.random,
}))
vi.mock('@/lib/api/settings', () => ({ isSMSAuthEnabled: () => mocks.smsEnabled() }))

import { POST } from '@/app/api/auth/otp/send/route'

function sendOtp(phone?: string) {
  return POST(
    new NextRequest('https://example.test/api/auth/otp/send', {
      method: 'POST',
      body: JSON.stringify({ phone }),
    })
  )
}

const counts = (recent: number, phoneDay: number, globalDay: number) => ({
  rows: [{ recent, phone_day: phoneDay, global_day: globalDay }],
})
const insertCalls = () =>
  mocks.query.mock.calls.filter(([text]) => /INSERT INTO phone_otps/.test(text as string))

beforeEach(() => {
  mocks.query.mockReset()
  mocks.random.mockClear()
  mocks.smsEnabled.mockResolvedValue(true)
  vi.stubEnv('DATABASE_URL', 'postgresql://synthetic@localhost/test')
  vi.stubEnv('NEXTAUTH_SECRET', 'test-secret')
  vi.stubEnv('NODE_ENV', 'development')
  vi.stubEnv('TWILIO_ACCOUNT_SID', '')
  vi.stubEnv('TWILIO_AUTH_TOKEN', '')
  vi.stubEnv('TWILIO_PHONE_NUMBER', '')
})
afterEach(() => vi.unstubAllEnvs())

it.each([
  { phone: undefined, error: 'Phone number is required' },
  { phone: '+442079460000', error: 'Invalid US phone number format' },
])(
  'rejects invalid input before consulting rate limits or generating a code',
  async ({ phone, error }) => {
    const response = await sendOtp(phone)

    expect(response.status).toBe(400)
    expect(await response.json()).toEqual({ error })
    expect(mocks.query).not.toHaveBeenCalled()
    expect(mocks.random).not.toHaveBeenCalled()
  }
)

it('does nothing when SMS sign-in is turned off (B102)', async () => {
  mocks.smsEnabled.mockResolvedValue(false)
  const response = await sendOtp('5551234567')
  expect(response.status).toBe(503)
  expect(mocks.query).not.toHaveBeenCalled()
  expect(mocks.random).not.toHaveBeenCalled()
})

it('stores nothing when production SMS is unavailable', async () => {
  vi.stubEnv('NODE_ENV', 'production')
  const response = await sendOtp('5551234567')
  expect(response.status).toBe(503)
  expect(await response.json()).toEqual({ error: 'SMS service not configured' })
  expect(mocks.query).not.toHaveBeenCalled()
  expect(mocks.random).not.toHaveBeenCalled()
})

it('checks the normalized phone against the one-a-minute limit before storing another code', async () => {
  mocks.query.mockResolvedValueOnce(counts(1, 1, 1))

  const response = await sendOtp('+1 (415) 555-0138')

  expect(response.status).toBe(429)
  expect(mocks.query).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('FROM phone_otps'), [
    '+14155550138',
  ])
  expect(mocks.random).not.toHaveBeenCalled()
})

it('caps codes per phone per day (B097)', async () => {
  mocks.query.mockResolvedValueOnce(counts(0, 5, 10))
  const response = await sendOtp('5551234567')
  expect(response.status).toBe(429)
  expect((await response.json()).error).toMatch(/too many codes.*today/i)
  expect(insertCalls()).toHaveLength(0)
})

it('caps codes for the whole site per day (B102)', async () => {
  mocks.query.mockResolvedValueOnce(counts(0, 0, 200))
  const response = await sendOtp('5551234567')
  expect(response.status).toBe(429)
  expect((await response.json()).error).toMatch(/not available right now/i)
  expect(insertCalls()).toHaveLength(0)
})

it('expires earlier codes and stores only a hash of a cryptographic code (B097, B103)', async () => {
  mocks.query.mockResolvedValue({ rows: [] })
  mocks.query.mockResolvedValueOnce(counts(0, 1, 1))

  const response = await sendOtp('5551234567')

  expect(response.status).toBe(200)
  expect(mocks.random).toHaveBeenCalledWith(100000, 1000000)
  expect((await response.json()).devCode).toBe('456789')
  const texts = mocks.query.mock.calls.map(([text]) => text as string)
  const expireIndex = texts.findIndex((text) =>
    /UPDATE phone_otps SET expires_at = NOW\(\)[\s\S]*verified = false/.test(text)
  )
  const insertIndex = texts.findIndex((text) =>
    /INSERT INTO phone_otps \(phone, code_hash/.test(text)
  )
  expect(expireIndex).toBeGreaterThanOrEqual(0)
  expect(insertIndex).toBeGreaterThan(expireIndex)
  const [, insertParams] = mocks.query.mock.calls[insertIndex] as [string, string[]]
  expect(insertParams[0]).toBe('+15551234567')
  expect(insertParams[1]).toMatch(/^[0-9a-f]{64}$/)
  expect(JSON.stringify(mocks.query.mock.calls)).not.toContain('456789')
})

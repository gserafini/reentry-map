// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  rate: vi.fn(),
  suggest: vi.fn(),
  resolve: vi.fn(),
  reverse: vi.fn(),
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: mocks.rate }))
vi.mock('@/lib/server/place-search', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server/place-search')>()),
  suggestPlaces: mocks.suggest,
  resolvePlace: mocks.resolve,
  reversePlace: mocks.reverse,
}))
vi.mock('@/lib/db/client', () => ({ sql: vi.fn() }))

import { GET as suggestGET } from '@/app/api/places/suggest/route'
import { GET as resolveGET } from '@/app/api/places/resolve/route'
import { GET as reverseGET } from '@/app/api/places/reverse/route'

const req = (path: string) => new NextRequest(`https://reentrymap.org/api/places/${path}`)
const place = {
  id: 'place:2171688',
  label: 'Somerset, KY',
  kind: 'place',
  state: 'KY',
  latitude: 37.09,
  longitude: -84.6,
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.rate.mockReturnValue({ allowed: true, remaining: 10, resetAt: Date.now() + 1000 })
})

describe('GET /api/places/suggest', () => {
  it('returns places with a day-long public cache', async () => {
    mocks.suggest.mockResolvedValue([place])
    const res = await suggestGET(req('suggest?q=somer'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ places: [place] })
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=86400')
    expect(mocks.suggest).toHaveBeenCalledWith('somer', 6)
  })
  it('rejects missing, 1-character and over-80-character queries', async () => {
    for (const q of ['suggest', 'suggest?q=a', `suggest?q=${'x'.repeat(81)}`]) {
      expect((await suggestGET(req(q))).status).toBe(400)
    }
    expect(mocks.suggest).not.toHaveBeenCalled()
  })
  it('accepts the 2 and 80 character bounds', async () => {
    mocks.suggest.mockResolvedValue([])
    expect((await suggestGET(req('suggest?q=ab'))).status).toBe(200)
    expect((await suggestGET(req(`suggest?q=${'x'.repeat(80)}`))).status).toBe(200)
  })
  it('rate limits with Retry-After', async () => {
    mocks.rate.mockReturnValue({ allowed: false, remaining: 0, resetAt: Date.now() + 5000 })
    const res = await suggestGET(req('suggest?q=somer'))
    expect(res.status).toBe(429)
    expect(res.headers.get('Retry-After')).toBeTruthy()
    expect(mocks.suggest).not.toHaveBeenCalled()
  })
  it('returns 500 without leaking details when the lookup fails', async () => {
    mocks.suggest.mockRejectedValue(new Error('db password leaked'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await suggestGET(req('suggest?q=somer'))
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('leaked')
  })
})

describe('GET /api/places/resolve', () => {
  it('returns the place', async () => {
    mocks.resolve.mockResolvedValue(place)
    const res = await resolveGET(req('resolve?id=place:2171688'))
    expect(await res.json()).toEqual({ place })
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=86400')
  })
  it('400s a malformed id and 404s an unknown one', async () => {
    expect((await resolveGET(req('resolve?id=bogus'))).status).toBe(400)
    expect((await resolveGET(req('resolve'))).status).toBe(400)
    mocks.resolve.mockResolvedValue(null)
    expect((await resolveGET(req('resolve?id=place:9999999'))).status).toBe(404)
  })
})

describe('GET /api/places/reverse', () => {
  it('returns the containing place', async () => {
    mocks.reverse.mockResolvedValue(place)
    const res = await reverseGET(req('reverse?lat=37.09&lng=-84.6'))
    expect(await res.json()).toEqual({ place })
    expect(mocks.reverse).toHaveBeenCalledWith(37.09, -84.6)
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=86400')
  })
  it('400s missing, non-numeric and out-of-range coordinates', async () => {
    for (const q of [
      'reverse',
      'reverse?lat=x&lng=1',
      'reverse?lat=95&lng=0',
      'reverse?lat=0&lng=181',
      'reverse?lat=&lng=',
    ])
      expect((await reverseGET(req(q))).status).toBe(400)
    expect(mocks.reverse).not.toHaveBeenCalled()
  })
  it('returns place: null when the point is outside coverage', async () => {
    mocks.reverse.mockResolvedValue(null)
    const res = await reverseGET(req('reverse?lat=0&lng=0'))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ place: null })
  })
})

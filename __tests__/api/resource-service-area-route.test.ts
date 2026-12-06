// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  sql: vi.fn(),
  rate: vi.fn(),
  boundaries: vi.fn(),
}))
vi.mock('@/lib/db/client', () => ({ sql: mocks.sql }))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: mocks.rate }))
vi.mock('@/lib/server/service-area-boundaries', () => ({
  getServiceAreaBoundaries: mocks.boundaries,
}))
import { GET } from '@/app/api/resources/[id]/service-area/route'

const ID = '5590a462-76af-4c53-ab4e-e6e15d879e9e'
const call = (id: string, headers: Record<string, string> = {}) =>
  GET(new NextRequest(`https://reentrymap.org/api/resources/${id}/service-area`, { headers }), {
    params: Promise.resolve({ id }),
  })

const payload = {
  kind: 'county',
  label: 'Pulaski County, KY',
  areas: [{ name: 'Pulaski County', kind: 'county', geoid: '21199', state: 'KY' }],
  unresolved: [],
  bbox: [-85, 36.9, -84.3, 37.4],
  geojson: { type: 'FeatureCollection', features: [] },
}

describe('GET /api/resources/[id]/service-area', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.rate.mockReturnValue({ allowed: true, remaining: 10, resetAt: Date.now() + 1000 })
    mocks.sql.mockResolvedValue([
      { state: 'KY', service_area: { type: 'county', values: ['Pulaski County, KY'] } },
    ])
    mocks.boundaries.mockResolvedValue(payload)
  })

  it('rejects ids that are not UUIDs without touching the database', async () => {
    const res = await call('not-a-uuid')
    expect(res.status).toBe(400)
    expect(mocks.sql).not.toHaveBeenCalled()
  })

  it('returns 404 for a missing or inactive resource', async () => {
    mocks.sql.mockResolvedValue([])
    const res = await call(ID)
    expect(res.status).toBe(404)
    expect(mocks.boundaries).not.toHaveBeenCalled()
  })

  it('only looks up active resources', async () => {
    await call(ID)
    const [strings, ...values] = mocks.sql.mock.calls[0] as [TemplateStringsArray, ...unknown[]]
    expect(strings.join('?')).toContain("status = 'active'")
    expect(values).toEqual([ID])
  })

  it('returns the resolved boundaries with public cache headers', async () => {
    const res = await call(ID)
    expect(res.status).toBe(200)
    expect(res.headers.get('Cache-Control')).toBe(
      'public, max-age=3600, stale-while-revalidate=86400'
    )
    expect(await res.json()).toEqual(payload)
    expect(mocks.boundaries).toHaveBeenCalledWith({
      state: 'KY',
      service_area: { type: 'county', values: ['Pulaski County, KY'] },
    })
  })

  it('rate limits by the trusted proxy client address', async () => {
    mocks.rate.mockReturnValue({ allowed: false, remaining: 0, resetAt: Date.now() + 5000 })
    const res = await call(ID, { 'x-forwarded-for': '9.9.9.9, 203.0.113.7' })
    expect(res.status).toBe(429)
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1)
    expect(mocks.rate.mock.calls[0][0]).toBe('service-area:203.0.113.7')
    expect(mocks.sql).not.toHaveBeenCalled()
  })

  it('does not cache or leak details on server errors', async () => {
    mocks.boundaries.mockRejectedValue(new Error('connection string postgres://secret'))
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await call(ID)
    spy.mockRestore()
    expect(res.status).toBe(500)
    expect(res.headers.get('Cache-Control')).toBeNull()
    expect(JSON.stringify(await res.json())).not.toContain('secret')
  })
})

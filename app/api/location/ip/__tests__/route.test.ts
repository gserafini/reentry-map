import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'

const monitor = vi.hoisted(() => vi.fn())
let xff = '203.0.113.77'

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-forwarded-for': xff }),
}))
vi.mock('@/lib/env', () => ({
  env: {
    USE_EXTERNAL_IP_IN_DEV: false,
    NEXT_PUBLIC_DEFAULT_CITY: 'Oakland',
    NEXT_PUBLIC_DEFAULT_REGION: 'California',
    NEXT_PUBLIC_DEFAULT_LATITUDE: 37.8,
    NEXT_PUBLIC_DEFAULT_LONGITUDE: -122.27,
  },
}))
vi.mock('@/lib/monitoring/dependency-monitor', () => ({ monitorGeoIPService: monitor }))

import { GET } from '../route'

describe('GET /api/location/ip privacy', () => {
  let fetchMock: ReturnType<typeof vi.fn>
  let logs: string[]

  beforeEach(() => {
    logs = []
    monitor.mockReset()
    fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    for (const m of ['log', 'warn', 'error'] as const) {
      vi.spyOn(console, m).mockImplementation((...a) => {
        logs.push(a.map((x) => (x instanceof Error ? x.message : JSON.stringify(x))).join(' '))
      })
    }
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('sends only the /24 to ipapi.co', async () => {
    xff = '203.0.113.77'
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({ city: 'Fresno', region: 'California', latitude: 1, longitude: 2 })
      )
    )
    const res = await GET()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const url = String(fetchMock.mock.calls[0][0])
    expect(url).toBe('https://ipapi.co/203.0.113.0/json/')
    expect(url).not.toContain('203.0.113.77')
    expect((await res.json()).city).toBe('Fresno')
  })

  it('sends only the /48 for IPv6', async () => {
    xff = '2001:db8:abcd:1234:5678:9abc:def0:1234'
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ city: 'X' })))
    await GET()
    const url = String(fetchMock.mock.calls[0][0])
    expect(url).toContain('2001:db8:abcd::')
    expect(url).not.toContain('1234:5678')
  })

  it('never logs or alerts with the raw IP on provider errors', async () => {
    xff = '203.0.113.77'
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: true, reason: 'RateLimited' }))
    )
    await GET()
    expect(monitor).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(monitor.mock.calls)).not.toContain('203.0.113')
    expect(logs.join('\n')).not.toContain('203.0.113.77')
  })

  it('does not call the provider when the address is unusable', async () => {
    xff = 'not-an-ip'
    const res = await GET()
    expect(fetchMock).not.toHaveBeenCalled()
    expect((await res.json()).isDefaultLocation).toBe(true)
  })
})

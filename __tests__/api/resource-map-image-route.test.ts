// @vitest-environment node
import sharp from 'sharp'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ sql: vi.fn(), boundaries: vi.fn() }))
vi.mock('@/lib/db/client', () => ({ sql: mocks.sql }))
vi.mock('@/lib/server/service-area-boundaries', () => ({
  getServiceAreaBoundaries: mocks.boundaries,
}))

import { GET } from '@/app/api/resources/[id]/map-image/route'

const ID = '3dc3b59e-0314-48c5-ba13-4075e6c4b1f1'
const call = (id = ID) =>
  GET(new Request(`https://reentrymap.org/api/resources/${id}/map-image`) as never, {
    params: Promise.resolve({ id }),
  })

async function tile() {
  return sharp({ create: { width: 256, height: 256, channels: 3, background: '#f2efe9' } })
    .png()
    .toBuffer()
}

describe('GET /api/resources/:id/map-image (free static map preview)', () => {
  beforeEach(async () => {
    vi.clearAllMocks()
    const bytes = await tile()
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(new Uint8Array(bytes), { headers: { 'content-type': 'image/png' } })
      )
    )
  })

  it('draws a building listing as street tiles with a pin, cached for a day', async () => {
    mocks.sql.mockResolvedValue([
      {
        latitude: 37.09,
        longitude: -84.6,
        address_type: 'physical',
        state: 'KY',
        service_area: null,
      },
    ])
    const response = await call()
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(response.headers.get('cache-control')).toMatch(/public/)
    const image = sharp(Buffer.from(await response.arrayBuffer()))
    const { width, height } = await image.metadata()
    expect([width, height]).toEqual([400, 300])
    const { data, info } = await image.raw().toBuffer({ resolveWithObject: true })
    // The pin sits just above the centre point (its tip marks the location).
    const at = (x: number, y: number) => (y * info.width + x) * info.channels
    const pin = at(200, 136)
    expect(data[pin + 2]).toBeGreaterThan(data[pin]) // blue pin over beige tiles
    const fetched = vi.mocked(fetch).mock.calls.map(([url]) => String(url))
    expect(fetched.every((url) => url.startsWith('https://tile.openstreetmap.org/15/'))).toBe(true)
  })

  it('draws a service area even when part of it cannot be matched', async () => {
    mocks.sql.mockResolvedValue([
      { latitude: null, longitude: null, address_type: 'hotline', state: 'OR', service_area: {} },
    ])
    mocks.boundaries.mockResolvedValue({
      label: 'Oregon',
      unresolved: ['Southwest Washington'],
      bbox: [-124.6, 41.9, -116.4, 46.3],
      geojson: {
        type: 'Feature',
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [-124.6, 41.9],
              [-116.4, 41.9],
              [-116.4, 46.3],
              [-124.6, 41.9],
            ],
          ],
        },
      },
    })
    const response = await call()
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/png')
  })

  it('returns 404 when there is nothing to draw, and 400 for a bad id', async () => {
    mocks.sql.mockResolvedValue([
      { latitude: null, longitude: null, address_type: 'hotline', state: 'TX', service_area: null },
    ])
    mocks.boundaries.mockResolvedValue({ label: '', unresolved: [], bbox: null, geojson: null })
    expect((await call()).status).toBe(404)
    expect((await call('not-an-id')).status).toBe(400)
  })
})

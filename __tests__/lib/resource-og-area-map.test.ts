import sharp from 'sharp'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const { sql, getServiceAreaBoundaries } = vi.hoisted(() => ({
  sql: vi.fn(),
  getServiceAreaBoundaries: vi.fn(),
}))
vi.mock('@/lib/db/client', () => ({ sql }))
vi.mock('@/lib/server/service-area-boundaries', () => ({ getServiceAreaBoundaries }))
import {
  getAreaTileLayout,
  getResourceAreaTarget,
  renderServiceAreaMap,
} from '@/lib/seo/resource-og-map'

const ID = '1a1a6e9b-422b-4272-b7b0-2428a4957754'
const PULASKI_BBOX: [number, number, number, number] = [-84.90698, 36.86713, -84.27858, 37.35573]
const square = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [-84.9, 36.87],
            [-84.28, 36.87],
            [-84.28, 37.35],
            [-84.9, 37.35],
            [-84.9, 36.87],
          ],
        ],
      },
    },
  ],
}
const pulaski = {
  kind: 'county',
  label: 'Pulaski County, KY',
  areas: [{ name: 'Pulaski County', kind: 'county', geoid: '21199', state: 'KY' }],
  unresolved: [],
  bbox: PULASKI_BBOX,
  geojson: square,
}

describe('service area sharing map', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.unstubAllGlobals()
  })

  it('fits the whole area inside the image and fills it', () => {
    const layout = getAreaTileLayout(PULASKI_BBOX, 286, 228)
    expect(layout).not.toBeNull()
    const [west, south, east, north] = PULASKI_BBOX
    const a = layout!.project(west, north)
    const b = layout!.project(east, south)
    expect(a.x).toBeGreaterThanOrEqual(0)
    expect(a.y).toBeGreaterThanOrEqual(0)
    expect(b.x).toBeLessThanOrEqual(286)
    expect(b.y).toBeLessThanOrEqual(228)
    // The limiting side uses nearly all of the padded frame.
    expect(Math.max((b.x - a.x) / (286 - 28), (b.y - a.y) / (228 - 28))).toBeGreaterThan(0.97)
    expect(layout!.tiles.length).toBeLessThanOrEqual(12)
  })

  it('does not draw areas too large to read, such as one crossing the antimeridian', () => {
    expect(getAreaTileLayout([-179.1, 51.2, 179.8, 71.4], 286, 228)).toBeNull()
  })

  it('uses only fully matched, non-physical service areas', async () => {
    sql.mockResolvedValue([{ address_type: 'regional', state: 'KY', service_area: {} }])
    getServiceAreaBoundaries.mockResolvedValue(pulaski)
    expect(await getResourceAreaTarget(ID)).toMatchObject({
      label: 'Pulaski County, KY',
      bbox: PULASKI_BBOX,
    })
    expect(sql.mock.calls[0][0].join('')).toContain("status = 'active'")

    getServiceAreaBoundaries.mockResolvedValue({ ...pulaski, unresolved: ['Southwest Washington'] })
    expect(await getResourceAreaTarget(ID)).toBeNull()

    getServiceAreaBoundaries.mockResolvedValue({ ...pulaski, bbox: null, geojson: null })
    expect(await getResourceAreaTarget(ID)).toBeNull()

    sql.mockResolvedValue([{ address_type: 'physical', state: 'KY', service_area: {} }])
    getServiceAreaBoundaries.mockResolvedValue(pulaski)
    expect(await getResourceAreaTarget(ID)).toBeNull()
    expect(await getResourceAreaTarget('not-a-resource')).toBeNull()
  })

  it('shades the area over street tiles', async () => {
    const tile = await sharp({
      create: { width: 256, height: 256, channels: 3, background: '#f2efe9' },
    })
      .png()
      .toBuffer()
    const fetcher = vi.fn(
      async () => new Response(new Uint8Array(tile), { headers: { 'content-type': 'image/png' } })
    )
    vi.stubGlobal('fetch', fetcher)
    const result = await renderServiceAreaMap({
      label: 'Pulaski County, KY',
      bbox: PULASKI_BBOX,
      geojson: square,
    })
    expect(result).toMatch(/^data:image\/png;base64,/)
    const bytes = Buffer.from(result!.split(',')[1], 'base64')
    const { data, info } = await sharp(bytes).raw().toBuffer({ resolveWithObject: true })
    expect(info).toMatchObject({ width: 286, height: 228 })
    const centre =
      (Math.floor(info.height / 2) * info.width + Math.floor(info.width / 2)) * info.channels
    // Inside the area: blue tint over the beige tile.
    expect(data[centre + 2]).toBeGreaterThan(data[centre])
    const corner = 0
    expect(data[corner]).toBe(0xf2)
    expect(fetcher.mock.calls[0][0]).toMatch(
      /^https:\/\/tile.openstreetmap.org\/\d+\/\d+\/\d+\.png$/
    )
  })

  it('falls back to the text panel when tiles fail', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    expect(
      await renderServiceAreaMap({ label: 'x', bbox: PULASKI_BBOX, geojson: square })
    ).toBeNull()
  })
})

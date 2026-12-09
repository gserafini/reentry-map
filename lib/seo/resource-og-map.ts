import sharp from 'sharp'
import { sql } from '@/lib/db/client'

export interface MapTarget {
  latitude: number
  longitude: number
}
interface MapRow {
  latitude: number | null
  longitude: number | null
  address_type: string | null
}
interface Tile {
  x: number
  y: number
  left: number
  top: number
}
export const RESOURCE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TILE_SIZE = 256
const ZOOM = 14
const WIDTH = 286
const HEIGHT = 228

export async function getResourceMapTarget(id: string | null): Promise<MapTarget | null> {
  if (!id || !RESOURCE_ID_PATTERN.test(id)) return null
  const [row] = await sql<MapRow[]>`
    SELECT latitude, longitude, address_type FROM resources
    WHERE id = ${id} AND status = 'active' LIMIT 1
  `
  if (
    !row ||
    row.address_type !== 'physical' ||
    typeof row.latitude !== 'number' ||
    typeof row.longitude !== 'number' ||
    !Number.isFinite(row.latitude) ||
    !Number.isFinite(row.longitude) ||
    (row.latitude === 0 && row.longitude === 0) ||
    Math.abs(row.latitude) > 85.05112878 ||
    Math.abs(row.longitude) > 180
  )
    return null
  return { latitude: row.latitude, longitude: row.longitude }
}

/** Web Mercator viewport: the published point is exactly at the image centre. */
export function getTileLayout(
  target: MapTarget,
  width = WIDTH,
  height = HEIGHT,
  zoom = ZOOM
): {
  zoom: number
  tiles: Tile[]
  pin: { x: number; y: number }
} {
  const scale = 2 ** zoom
  const sin = Math.sin((target.latitude * Math.PI) / 180)
  const centreX = ((target.longitude + 180) / 360) * scale * TILE_SIZE
  const centreY = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale * TILE_SIZE
  const left = Math.floor(centreX - width / 2)
  const top = Math.floor(centreY - height / 2)
  const tiles: Tile[] = []
  for (let y = Math.floor(top / TILE_SIZE); y <= Math.floor((top + height - 1) / TILE_SIZE); y++) {
    for (
      let x = Math.floor(left / TILE_SIZE);
      x <= Math.floor((left + width - 1) / TILE_SIZE);
      x++
    ) {
      if (y >= 0 && y < scale)
        tiles.push({
          x: ((x % scale) + scale) % scale,
          y,
          left: x * TILE_SIZE - left,
          top: y * TILE_SIZE - top,
        })
    }
  }
  return { zoom, tiles, pin: { x: width / 2, y: height / 2 } }
}

interface TileGrid {
  zoom: number
  tiles: Tile[]
}

/** Only on-demand viewport tiles; identifiable requests and a seven-day shared cache. */
async function composeTiles(
  layout: TileGrid,
  overlaySvg?: string,
  width = WIDTH,
  height = HEIGHT,
  output?: { width: number; height: number }
): Promise<string | null> {
  try {
    const layers = await Promise.all(
      layout.tiles.map(async (tile) => {
        const response = await fetch(
          `https://tile.openstreetmap.org/${layout.zoom}/${tile.x}/${tile.y}.png`,
          {
            headers: {
              'User-Agent': 'ReentryMap/1.0 (+https://reentrymap.org)',
              Referer: 'https://reentrymap.org/',
            },
            next: { revalidate: 604800 },
            signal: AbortSignal.timeout(5000),
          }
        )
        if (!response.ok || !response.headers.get('content-type')?.startsWith('image/png'))
          throw new Error('Map tile unavailable')
        const bytes = Buffer.from(await response.arrayBuffer())
        if (bytes.length > 1024 * 1024) throw new Error('Map tile exceeds size limit')
        const cropLeft = Math.max(0, -tile.left),
          cropTop = Math.max(0, -tile.top)
        const left = Math.max(0, tile.left),
          top = Math.max(0, tile.top)
        const tileWidth = Math.min(TILE_SIZE - cropLeft, width - left)
        const tileHeight = Math.min(TILE_SIZE - cropTop, height - top)
        const input = await sharp(bytes, { limitInputPixels: TILE_SIZE * TILE_SIZE })
          .extract({ left: cropLeft, top: cropTop, width: tileWidth, height: tileHeight })
          .png()
          .toBuffer()
        return { input, left, top }
      })
    )
    if (overlaySvg) layers.push({ input: Buffer.from(overlaySvg), left: 0, top: 0 })
    let image = await sharp({
      create: { width, height, channels: 3, background: '#e8f0f6' },
    })
      .composite(layers)
      .png()
      .toBuffer()
    if (output && (output.width !== width || output.height !== height))
      image = await sharp(image).resize(output.width, output.height).png().toBuffer()
    return `data:image/png;base64,${image.toString('base64')}`
  } catch {
    // No guessed position, fabricated roads or private provider error details.
    return null
  }
}

export async function renderResourceMap(target: MapTarget): Promise<string | null> {
  return composeTiles(getTileLayout(target))
}

// ---------------------------------------------------------------------------
// Service areas: the whole county, city or state outline for non-physical listings.

export interface AreaTarget {
  label: string
  bbox: [number, number, number, number]
  geojson: object
}

interface AreaRow {
  address_type: string | null
  state: string | null
  service_area: unknown
}

const AREA_PADDING = 14
const AREA_MIN_ZOOM = 3
const AREA_MAX_ZOOM = 13
// Larger areas (or ones crossing the antimeridian) are not readable at this size.
const AREA_MAX_SPAN_DEGREES = 30

function mercatorPixel(longitude: number, latitude: number, zoom: number) {
  const scale = 2 ** zoom * TILE_SIZE
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, latitude))
  const sin = Math.sin((clamped * Math.PI) / 180)
  return {
    x: ((longitude + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
  }
}

/**
 * Tiles and a projection for an image that shows the whole bounding box. Tiles
 * come from the next whole zoom level onto a larger canvas that is then scaled
 * down to the output size, so any area fills the frame. project() returns output
 * pixels; canvas* and scale describe the intermediate canvas.
 */
export function getAreaTileLayout(
  bbox: [number, number, number, number],
  width = WIDTH,
  height = HEIGHT
):
  | (TileGrid & {
      project: (longitude: number, latitude: number) => { x: number; y: number }
      canvasWidth: number
      canvasHeight: number
      scale: number
    })
  | null {
  const [west, south, east, north] = bbox
  if (![west, south, east, north].every(Number.isFinite)) return null
  if (east - west > AREA_MAX_SPAN_DEGREES || north - south > AREA_MAX_SPAN_DEGREES) return null
  if (east <= west || north <= south) return null

  const a0 = mercatorPixel(west, north, 0)
  const b0 = mercatorPixel(east, south, 0)
  const exactZoom = Math.min(
    Math.log2((width - 2 * AREA_PADDING) / (b0.x - a0.x)),
    Math.log2((height - 2 * AREA_PADDING) / (b0.y - a0.y))
  )
  const fractionalZoom = Math.max(AREA_MIN_ZOOM, Math.min(AREA_MAX_ZOOM, exactZoom))
  const zoom = Math.ceil(fractionalZoom - 1e-9)
  const scale = 2 ** (zoom - fractionalZoom)
  const canvasWidth = Math.round(width * scale)
  const canvasHeight = Math.round(height * scale)
  const a = mercatorPixel(west, north, zoom)
  const b = mercatorPixel(east, south, zoom)
  const left = Math.floor((a.x + b.x) / 2 - canvasWidth / 2)
  const top = Math.floor((a.y + b.y) / 2 - canvasHeight / 2)
  const worldTiles = 2 ** zoom
  const tiles: Tile[] = []
  for (
    let y = Math.floor(top / TILE_SIZE);
    y <= Math.floor((top + canvasHeight - 1) / TILE_SIZE);
    y++
  ) {
    for (
      let x = Math.floor(left / TILE_SIZE);
      x <= Math.floor((left + canvasWidth - 1) / TILE_SIZE);
      x++
    ) {
      if (y >= 0 && y < worldTiles)
        tiles.push({
          x: ((x % worldTiles) + worldTiles) % worldTiles,
          y,
          left: x * TILE_SIZE - left,
          top: y * TILE_SIZE - top,
        })
    }
  }
  const project = (longitude: number, latitude: number) => {
    const point = mercatorPixel(longitude, latitude, zoom)
    return { x: (point.x - left) / scale, y: (point.y - top) / scale }
  }
  return { zoom, tiles, project, canvasWidth, canvasHeight, scale }
}

type Ring = number[][]

function collectPolygons(geojson: unknown): Ring[][] {
  const polygons: Ring[][] = []
  const visit = (geometry: { type?: string; coordinates?: unknown } | null | undefined) => {
    if (!geometry) return
    if (geometry.type === 'Polygon') polygons.push(geometry.coordinates as Ring[])
    else if (geometry.type === 'MultiPolygon') polygons.push(...(geometry.coordinates as Ring[][]))
  }
  const root = geojson as {
    type?: string
    features?: { geometry?: { type?: string; coordinates?: unknown } }[]
    geometry?: { type?: string; coordinates?: unknown }
  }
  if (root?.type === 'FeatureCollection') root.features?.forEach((f) => visit(f.geometry))
  else if (root?.type === 'Feature') visit(root.geometry)
  else visit(root as { type?: string; coordinates?: unknown })
  return polygons
}

export async function getResourceAreaTarget(id: string | null): Promise<AreaTarget | null> {
  if (!id || !RESOURCE_ID_PATTERN.test(id)) return null
  const [row] = await sql<AreaRow[]>`
    SELECT address_type, state, service_area FROM resources
    WHERE id = ${id} AND status = 'active' LIMIT 1
  `
  if (!row || row.address_type === 'physical') return null
  const { getServiceAreaBoundaries } = await import('@/lib/server/service-area-boundaries')
  const area = await getServiceAreaBoundaries(row)
  // Only fully matched areas: a partial outline would understate the coverage.
  if (!area.geojson || !area.bbox || area.unresolved.length > 0) return null
  return { label: area.label, bbox: area.bbox, geojson: area.geojson }
}

export async function renderServiceAreaMap(
  target: AreaTarget,
  width = WIDTH,
  height = HEIGHT
): Promise<string | null> {
  const layout = getAreaTileLayout(target.bbox, width, height)
  if (!layout) return null
  const path = collectPolygons(target.geojson)
    .flatMap((polygon) =>
      polygon.map(
        (ring) =>
          ring
            .map(([longitude, latitude], index) => {
              const point = layout.project(longitude, latitude)
              const x = point.x * layout.scale
              const y = point.y * layout.scale
              return `${index === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`
            })
            .join('') + 'Z'
      )
    )
    .join('')
  if (!path) return null
  // The overlay is drawn on the intermediate canvas, then scaled with the tiles.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.canvasWidth}" height="${layout.canvasHeight}"><path d="${path}" fill="#1976d2" fill-opacity="0.22" fill-rule="evenodd" stroke="#0d47a1" stroke-width="${(2.5 * layout.scale).toFixed(2)}" stroke-linejoin="round"/></svg>`
  return composeTiles(layout, svg, layout.canvasWidth, layout.canvasHeight, { width, height })
}

// ---------------------------------------------------------------------------
// Listing page preview: a free static map (OpenStreetMap tiles, our own drawing). The
// interactive Google map, which bills per load, opens only when a visitor asks for it.

export const LISTING_MAP_WIDTH = 400
export const LISTING_MAP_HEIGHT = 300
const LISTING_MAP_ZOOM = 15

interface ListingMapRow {
  latitude: number | null
  longitude: number | null
  address_type: string | null
  state: string | null
  service_area: unknown
}

function pinSvg(width: number, height: number): string {
  // Same pin as the share image; its tip marks the exact point at the centre.
  const pinWidth = 34
  const pinHeight = 43
  const left = width / 2 - pinWidth / 2
  const top = height / 2 - pinHeight
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><g transform="translate(${left} ${top}) scale(${pinWidth / 38})"><path d="M19 2C9.6 2 2 9.6 2 19c0 12.7 17 26 17 26S36 31.7 36 19C36 9.6 28.4 2 19 2Z" fill="#1565c0" stroke="white" stroke-width="3"/><circle cx="19" cy="19" r="6" fill="white"/></g></svg>`
}

/**
 * PNG preview for a listing page: the building with a pin, or the matched service area.
 * Unmatched parts of an area are listed beside the map by the page, so a partial area is drawn.
 */
export async function renderListingMapPng(id: string | null): Promise<Buffer | null> {
  if (!id || !RESOURCE_ID_PATTERN.test(id)) return null
  const [row] = await sql<ListingMapRow[]>`
    SELECT latitude, longitude, address_type, state, service_area FROM resources
    WHERE id = ${id} AND status = 'active' LIMIT 1
  `
  if (!row) return null
  let dataUrl: string | null = null
  if (row.address_type === 'physical') {
    const latitude = Number(row.latitude)
    const longitude = Number(row.longitude)
    if (
      row.latitude == null ||
      row.longitude == null ||
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      (latitude === 0 && longitude === 0) ||
      Math.abs(latitude) > 85.05112878
    )
      return null
    const layout = getTileLayout(
      { latitude, longitude },
      LISTING_MAP_WIDTH,
      LISTING_MAP_HEIGHT,
      LISTING_MAP_ZOOM
    )
    dataUrl = await composeTiles(
      layout,
      pinSvg(LISTING_MAP_WIDTH, LISTING_MAP_HEIGHT),
      LISTING_MAP_WIDTH,
      LISTING_MAP_HEIGHT
    )
  } else {
    const { getServiceAreaBoundaries } = await import('@/lib/server/service-area-boundaries')
    const area = await getServiceAreaBoundaries(row)
    if (!area.geojson || !area.bbox) return null
    dataUrl = await renderServiceAreaMap(
      { label: area.label, bbox: area.bbox, geojson: area.geojson },
      LISTING_MAP_WIDTH,
      LISTING_MAP_HEIGHT
    )
  }
  return dataUrl ? Buffer.from(dataUrl.split(',')[1], 'base64') : null
}

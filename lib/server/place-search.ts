/**
 * Free place search for the "Where?" box, backed by the Census boundaries already in
 * geo_boundaries (migrations 037, 039). Replaces Google Places autocomplete, which bills
 * per lookup. Covers states, counties, incorporated places/CDPs and, in the strong-MCD
 * states, governmental towns. ZIP codes are not covered.
 *
 * All SQL is postgres.js tagged templates: every user value is a bound parameter.
 */
import { sql } from '@/lib/db/client'
import { normalizeGeoName } from '@/lib/utils/geo-name-key.mjs'
import { US_STATE_NAMES, stateAbbrFromText } from '@/lib/utils/service-area-names'
import { GOVERNMENTAL_COUSUB_STATES } from '@/lib/server/service-area-boundaries'

export type PlaceKind = 'state' | 'county' | 'place' | 'cousub' | 'zip'

export interface PlaceResult {
  /** "<kind>:<geoid>", e.g. "place:2171688" */
  id: string
  /** "Somerset, KY" | "Pulaski County, KY" | "Kentucky" */
  label: string
  kind: PlaceKind
  state: string
  latitude: number
  longitude: number
}

export interface ParsedPlaceQuery {
  nameKey: string
  /** State abbreviations to restrict to, or null for all states. */
  states: string[] | null
}

interface PlaceRow {
  kind: PlaceKind
  geoid: string
  state_abbr: string
  name: string
  name_lsad: string | null
  latitude: number
  longitude: number
}

const COUSUB_STATES = [...GOVERNMENTAL_COUSUB_STATES]
const STATE_ENTRIES = Object.entries(US_STATE_NAMES).map(
  ([abbr, name]) => [abbr, normalizeGeoName(name)] as const
)
const PLACE_ID = /^(state|county|place|cousub):([0-9]{2,10})$/
const ZIP_ID = /^zip:([0-9]{5})$/
const ZIP_PREFIX = /^\s*([0-9]{3,5})\s*$/
const DEFAULT_LIMIT = 6
const MAX_LIMIT = 20

/** States named by a partly typed state ("ken" -> KY); an exact abbreviation wins. */
function statesMatching(stateKey: string): string[] {
  const upper = stateKey.toUpperCase()
  if (stateKey.length === 2 && US_STATE_NAMES[upper]) return [upper]
  // One typed letter ("Somerset, K"): every state whose abbreviation starts with it.
  if (stateKey.length === 1) {
    return Object.keys(US_STATE_NAMES)
      .filter((abbr) => abbr.startsWith(upper))
      .sort()
  }
  return STATE_ENTRIES.filter(([, key]) => key.startsWith(stateKey)).map(([abbr]) => abbr)
}

/**
 * Normalize typed text to a name-key prefix and detect an optional state:
 * "Somerset, KY", "somerset ky", "pulaski county kentucky", "somerset, ken".
 * A lone state name/abbreviation stays the name being searched ("texas").
 */
export function parsePlaceQuery(query: string): ParsedPlaceQuery | null {
  const raw = String(query ?? '').trim()

  const comma = raw.lastIndexOf(',')
  if (comma > 0) {
    const nameKey = normalizeGeoName(raw.slice(0, comma))
    const stateKey = normalizeGeoName(raw.slice(comma + 1))
    if (nameKey && stateKey) {
      const states = statesMatching(stateKey)
      if (states.length > 0) return { nameKey, states }
    }
    // A state part we cannot read yet: search the town name alone rather than nothing.
    if (nameKey) return { nameKey, states: null }
  }

  const key = normalizeGeoName(raw)
  if (!key) return null
  const tokens = key.split(' ')
  for (let n = Math.min(3, tokens.length - 1); n >= 1; n--) {
    const suffix = tokens.slice(-n).join(' ')
    const isAbbr = n === 1 && suffix.length === 2
    if (n === 1 && !isAbbr && suffix.length < 3) continue
    const abbr = stateAbbrFromText(suffix)
    if (abbr) return { nameKey: tokens.slice(0, -n).join(' '), states: [abbr] }
  }
  return { nameKey: key, states: null }
}

interface ZipRow {
  zip: string
  latitude: number
  longitude: number
  place_label: string | null
  state_abbr: string | null
}

function zipResult(row: ZipRow): PlaceResult {
  return {
    id: `zip:${row.zip}`,
    label: row.place_label ? `${row.zip} (${row.place_label})` : row.zip,
    kind: 'zip',
    state: row.state_abbr || '',
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
  }
}

/** ZIP codes starting with 3-5 typed digits (Census ZCTA centroids, table zip_centroids). */
async function suggestZips(prefix: string, take: number): Promise<PlaceResult[]> {
  const rows = await sql<ZipRow[]>`
    SELECT zip, latitude, longitude, place_label, state_abbr
    FROM zip_centroids
    WHERE zip LIKE ${prefix + '%'}
    ORDER BY zip
    LIMIT ${take}
  `
  return rows.map(zipResult)
}

export function parsePlaceId(id: string): { kind: PlaceKind; geoid: string } | null {
  const zip = ZIP_ID.exec(String(id ?? ''))
  if (zip) return { kind: 'zip', geoid: zip[1] }
  const match = PLACE_ID.exec(String(id ?? ''))
  return match ? { kind: match[1] as PlaceKind, geoid: match[2] } : null
}

export function isValidLatLng(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
}

function labelFor(row: PlaceRow): string {
  if (row.kind === 'state') return row.name
  if (row.kind === 'county') return `${row.name_lsad || row.name}, ${row.state_abbr}`
  return `${row.name}, ${row.state_abbr}`
}

function toResult(row: PlaceRow): PlaceResult {
  return {
    id: `${row.kind}:${row.geoid}`,
    label: labelFor(row),
    kind: row.kind,
    state: row.state_abbr,
    latitude: Number(row.latitude),
    longitude: Number(row.longitude),
  }
}

/**
 * Prefix suggestions. Order: exact name match, then states, then incorporated places, then
 * towns and CDPs (each tier by land area, bigger first), then counties. Incorporated places
 * lead because township land areas are huge and would bury real cities ("somer" -> Somerset, KY). Towns (county subdivisions) appear only in the strong
 * MCD states and only when no same-named place exists in that state.
 */
export async function suggestPlaces(query: string, limit = DEFAULT_LIMIT): Promise<PlaceResult[]> {
  const zipPrefix = ZIP_PREFIX.exec(query)
  if (zipPrefix) {
    return suggestZips(
      zipPrefix[1],
      Math.min(Math.max(1, Math.trunc(limit) || DEFAULT_LIMIT), MAX_LIMIT)
    )
  }
  const parsed = parsePlaceQuery(query)
  if (!parsed) return []
  const take = Math.min(Math.max(1, Math.trunc(limit) || DEFAULT_LIMIT), MAX_LIMIT)
  const fetchCount = take * 3 // headroom for duplicate labels
  const { nameKey, states } = parsed

  const rows = await sql<PlaceRow[]>`
    SELECT c.kind, c.geoid, c.state_abbr, c.name, c.name_lsad,
           ST_Y(pt.p) AS latitude, ST_X(pt.p) AS longitude
    FROM (
      SELECT g.kind, g.geoid, g.state_abbr, g.name, g.name_lsad, g.geom
      FROM geo_boundaries g
      WHERE g.name_key LIKE ${nameKey + '%'}
        AND (${states}::text[] IS NULL OR g.state_abbr = ANY(${states}::text[]))
        AND (
          g.kind IN ('state', 'county', 'place')
          OR (
            g.kind = 'cousub'
            AND g.state_abbr = ANY(${COUSUB_STATES}::text[])
            AND NOT EXISTS (
              SELECT 1 FROM geo_boundaries p
              WHERE p.kind = 'place' AND p.state_abbr = g.state_abbr AND p.name_key = g.name_key
            )
          )
        )
      ORDER BY
        (g.name_key = ${nameKey}) DESC,
        CASE
          WHEN g.kind = 'state' THEN 0
          WHEN g.kind = 'place' AND COALESCE(g.name_lsad, '') !~ ' CDP$' THEN 1
          WHEN g.kind = 'county' THEN 3
          ELSE 2
        END,
        g.land_area DESC NULLS LAST,
        g.geoid
      LIMIT ${fetchCount}
    ) c
    CROSS JOIN LATERAL (SELECT ST_PointOnSurface(c.geom) AS p) pt
  `
  const seen = new Set<string>()
  const out: PlaceResult[] = []
  for (const row of rows) {
    const result = toResult(row)
    if (seen.has(result.label)) continue
    seen.add(result.label)
    out.push(result)
    if (out.length === take) break
  }
  return out
}

/** One place by id; null for a malformed or unknown id. */
export async function resolvePlace(id: string): Promise<PlaceResult | null> {
  const parsed = parsePlaceId(id)
  if (!parsed) return null
  if (parsed.kind === 'zip') {
    const [zip] = await sql<ZipRow[]>`
      SELECT zip, latitude, longitude, place_label, state_abbr
      FROM zip_centroids WHERE zip = ${parsed.geoid} LIMIT 1
    `
    return zip ? zipResult(zip) : null
  }
  const [row] = await sql<PlaceRow[]>`
    SELECT g.kind, g.geoid, g.state_abbr, g.name, g.name_lsad,
           ST_Y(pt.p) AS latitude, ST_X(pt.p) AS longitude
    FROM geo_boundaries g
    CROSS JOIN LATERAL (SELECT ST_PointOnSurface(g.geom) AS p) pt
    WHERE g.kind = ${parsed.kind} AND g.geoid = ${parsed.geoid}
    LIMIT 1
  `
  return row ? toResult(row) : null
}

/**
 * The most local named area containing a point: an incorporated place; else, in the strong
 * MCD states, the governmental town; else a Census-designated place; else the county.
 * Null for invalid coordinates or a point outside Census coverage.
 */
export async function reversePlace(lat: number, lng: number): Promise<PlaceResult | null> {
  if (!isValidLatLng(lat, lng)) return null
  const [row] = await sql<PlaceRow[]>`
    WITH pt AS (SELECT ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326) AS p)
    SELECT c.kind, c.geoid, c.state_abbr, c.name, c.name_lsad,
           ST_Y(s.p) AS latitude, ST_X(s.p) AS longitude
    FROM (
      SELECT g.kind, g.geoid, g.state_abbr, g.name, g.name_lsad, g.geom,
             CASE
               WHEN g.kind = 'place' AND COALESCE(g.name_lsad, '') !~ ' CDP$' THEN 1
               WHEN g.kind = 'cousub' THEN 2
               WHEN g.kind = 'place' THEN 3
               ELSE 4
             END AS rank
      FROM geo_boundaries g, pt
      WHERE g.kind IN ('place', 'cousub', 'county')
        AND (g.kind <> 'cousub' OR g.state_abbr = ANY(${COUSUB_STATES}::text[]))
        AND ST_Covers(g.geom, pt.p)
      ORDER BY rank, g.land_area DESC NULLS LAST
      LIMIT 1
    ) c
    CROSS JOIN LATERAL (SELECT ST_PointOnSurface(c.geom) AS p) s
  `
  return row ? toResult(row) : null
}

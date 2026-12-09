/**
 * Resolve a resource's service_area to exact Census boundaries (geo_boundaries,
 * migration 037). Only values that match a boundary exactly are drawn; everything
 * else is reported in `unresolved` so callers never show a guessed shape.
 */
import { sql } from '@/lib/db/client'
import {
  US_STATE_NAMES,
  parseServiceArea,
  type ServiceAreaLookup,
} from '@/lib/utils/service-area-names'

export type ServiceAreaKind = 'county' | 'city' | 'state' | 'region' | 'nationwide' | 'none'

export interface ServiceAreaBoundaryArea {
  name: string
  kind: 'state' | 'county' | 'place' | 'cousub'
  geoid: string
  state: string
}

export interface ServiceAreaBoundaries {
  kind: ServiceAreaKind
  label: string
  areas: ServiceAreaBoundaryArea[]
  unresolved: string[]
  bbox: [number, number, number, number] | null
  geojson: GeoJSON.FeatureCollection | null
}

export interface ServiceAreaResourceInput {
  state?: string | null
  service_area?: unknown
}

export interface BoundaryCandidate {
  kind: 'state' | 'county' | 'place' | 'cousub'
  geoid: string
  state_abbr: string
  name: string
  name_lsad: string | null
  name_key: string
  land_area: number
}

/**
 * County subdivisions are governmental towns only in these states (strong MCDs).
 * Elsewhere they are Census-designated CCDs/UTs and must never stand in for a city.
 */
export const GOVERNMENTAL_COUSUB_STATES = new Set([
  'CT',
  'ME',
  'MA',
  'MI',
  'MN',
  'NH',
  'NJ',
  'NY',
  'PA',
  'RI',
  'VT',
  'WI',
])

const MAX_LISTED_AREAS = 5

function isCdp(candidate: BoundaryCandidate): boolean {
  return candidate.kind === 'place' && /\sCDP$/.test(candidate.name_lsad ?? '')
}

/**
 * Choose the boundary for one lookup, or null when nothing matches exactly.
 * Places win over county subdivisions; a Census-designated place (CDP) yields to a
 * same-named governmental town (so "Berlin, CT" is the town, not a village-sized CDP).
 * Ties within a rank go to the largest land area.
 */
export function pickBoundary(
  lookup: ServiceAreaLookup,
  candidates: BoundaryCandidate[]
): BoundaryCandidate | null {
  const matches = candidates.filter(
    (c) =>
      c.state_abbr === lookup.state &&
      (lookup.kind === 'state' ? c.kind === 'state' : c.name_key === lookup.nameKey)
  )
  const byLargest = (a: BoundaryCandidate, b: BoundaryCandidate) =>
    b.land_area - a.land_area || a.geoid.localeCompare(b.geoid)

  if (lookup.kind === 'state') return matches.sort(byLargest)[0] ?? null
  if (lookup.kind === 'county') {
    return matches.filter((c) => c.kind === 'county').sort(byLargest)[0] ?? null
  }

  const places = matches.filter((c) => c.kind === 'place')
  const fullPlaces = places.filter((c) => !isCdp(c)).sort(byLargest)
  if (fullPlaces.length) return fullPlaces[0]
  if (GOVERNMENTAL_COUSUB_STATES.has(lookup.state)) {
    const towns = matches.filter((c) => c.kind === 'cousub').sort(byLargest)
    if (towns.length) return towns[0]
  }
  return places.filter(isCdp).sort(byLargest)[0] ?? null
}

function joinList(items: string[]): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

function areaLabel(area: ServiceAreaBoundaryArea): string {
  if (area.kind === 'state') return area.name
  return `${area.name}, ${area.state}`
}

/** Human label, e.g. "Pulaski County, KY" or "Charleston, Berkeley and Dorchester counties, SC". */
export function buildServiceAreaLabel(areas: ServiceAreaBoundaryArea[]): string {
  if (areas.length === 0) return ''
  if (areas.length === 1) return areaLabel(areas[0])

  const states = [...new Set(areas.map((a) => a.state))]
  const singleState = states.length === 1
  const stateName = (abbr: string) => US_STATE_NAMES[abbr] ?? abbr

  if (areas.every((a) => a.kind === 'county')) {
    if (areas.length > MAX_LISTED_AREAS) {
      return singleState
        ? `${areas.length} counties in ${stateName(states[0])}`
        : `${areas.length} counties in ${states.length} states`
    }
    if (singleState) {
      if (areas.every((a) => a.name.endsWith(' County'))) {
        return `${joinList(areas.map((a) => a.name.replace(/ County$/, '')))} counties, ${states[0]}`
      }
      return `${joinList(areas.map((a) => a.name))}, ${states[0]}`
    }
    return joinList(areas.map(areaLabel))
  }

  if (areas.every((a) => a.kind === 'place' || a.kind === 'cousub')) {
    if (areas.length > MAX_LISTED_AREAS) {
      return singleState
        ? `${areas.length} cities and towns in ${stateName(states[0])}`
        : `${areas.length} cities and towns in ${states.length} states`
    }
    return singleState
      ? `${joinList(areas.map((a) => a.name))}, ${states[0]}`
      : joinList(areas.map(areaLabel))
  }

  if (areas.length > MAX_LISTED_AREAS) return `${areas.length} service areas`
  return joinList(areas.map(areaLabel))
}

export function deriveServiceAreaKind(areas: ServiceAreaBoundaryArea[]): ServiceAreaKind {
  if (areas.length === 0) return 'none'
  if (areas.every((a) => a.kind === 'county')) return areas.length === 1 ? 'county' : 'region'
  if (areas.every((a) => a.kind === 'state')) return areas.length === 1 ? 'state' : 'region'
  if (areas.every((a) => a.kind === 'place' || a.kind === 'cousub')) return 'city'
  return 'region'
}

const EMPTY: ServiceAreaBoundaries = {
  kind: 'none',
  label: '',
  areas: [],
  unresolved: [],
  bbox: null,
  geojson: null,
}

interface CandidateRow {
  kind: BoundaryCandidate['kind']
  geoid: string
  state_abbr: string
  name: string
  name_lsad: string | null
  name_key: string
  land_area: string | number | null
}

interface GeometryRow {
  west: number | null
  south: number | null
  east: number | null
  north: number | null
  geojson: string | null
}

export async function getServiceAreaBoundaries(
  resource: ServiceAreaResourceInput,
  options: { geometry?: boolean } = {}
): Promise<ServiceAreaBoundaries> {
  const parsed = parseServiceArea(resource.service_area, resource.state)

  if (parsed.nationwide) {
    return { ...EMPTY, kind: 'nationwide', label: 'Nationwide', unresolved: parsed.unparsed }
  }
  if (parsed.lookups.length === 0) {
    return { ...EMPTY, unresolved: parsed.unparsed }
  }

  const kinds = new Set<string>()
  for (const lookup of parsed.lookups) {
    if (lookup.kind === 'place-or-cousub') {
      kinds.add('place')
      kinds.add('cousub')
    } else {
      kinds.add(lookup.kind)
    }
  }
  const states = [...new Set(parsed.lookups.map((l) => l.state))]
  const keys = [...new Set(parsed.lookups.map((l) => l.nameKey))]

  const rows = await sql<CandidateRow[]>`
    SELECT kind, geoid, state_abbr, name, name_lsad, name_key, land_area
    FROM geo_boundaries
    WHERE kind = ANY(${[...kinds]}::text[])
      AND state_abbr = ANY(${states}::char(2)[])
      AND (kind = 'state' OR name_key = ANY(${keys}::text[]))
  `
  const candidates: BoundaryCandidate[] = rows.map((row) => ({
    kind: row.kind,
    geoid: row.geoid,
    state_abbr: row.state_abbr,
    name: row.name,
    name_lsad: row.name_lsad,
    name_key: row.name_key,
    land_area: Number(row.land_area ?? 0),
  }))

  const areas: ServiceAreaBoundaryArea[] = []
  const unresolved = [...parsed.unparsed]
  const seen = new Set<string>()
  for (const lookup of parsed.lookups) {
    const match = pickBoundary(lookup, candidates)
    if (!match) {
      unresolved.push(lookup.raw)
      continue
    }
    const id = `${match.kind}:${match.geoid}`
    if (seen.has(id)) continue
    seen.add(id)
    areas.push({
      name: match.kind === 'county' ? (match.name_lsad ?? match.name) : match.name,
      kind: match.kind,
      geoid: match.geoid,
      state: match.state_abbr,
    })
  }

  if (areas.length === 0) return { ...EMPTY, unresolved }
  // Label and unmatched parts only (listing pages): skip the outline query.
  if (options.geometry === false) {
    return {
      kind: deriveServiceAreaKind(areas),
      label: buildServiceAreaLabel(areas),
      areas,
      unresolved,
      bbox: null,
      geojson: null,
    }
  }

  const [geometry] = await sql<GeometryRow[]>`
    WITH picked AS (
      SELECT g.geom
      FROM geo_boundaries g
      JOIN unnest(${areas.map((a) => a.kind)}::text[], ${areas.map((a) => a.geoid)}::text[])
        AS p(kind, geoid) ON g.kind = p.kind AND g.geoid = p.geoid
    ), merged AS (
      SELECT ST_Union(geom) AS geom FROM picked
    )
    SELECT ST_XMin(geom) AS west, ST_YMin(geom) AS south,
           ST_XMax(geom) AS east, ST_YMax(geom) AS north,
           ST_AsGeoJSON(
             ST_SimplifyPreserveTopology(
               geom,
               GREATEST(0.0001, GREATEST(ST_XMax(geom) - ST_XMin(geom), ST_YMax(geom) - ST_YMin(geom)) / 1200)
             ),
             5
           ) AS geojson
    FROM merged
  `

  const label = buildServiceAreaLabel(areas)
  const kind = deriveServiceAreaKind(areas)

  if (!geometry?.geojson || geometry.west == null) {
    return { kind, label, areas, unresolved, bbox: null, geojson: null }
  }

  const round = (n: number) => Math.round(n * 1e5) / 1e5
  return {
    kind,
    label,
    areas,
    unresolved,
    bbox: [
      round(Number(geometry.west)),
      round(Number(geometry.south)),
      round(Number(geometry.east)),
      round(Number(geometry.north)),
    ],
    geojson: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: { name: label, kind },
          geometry: JSON.parse(geometry.geojson) as GeoJSON.Geometry,
        },
      ],
    },
  }
}

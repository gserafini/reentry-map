#!/usr/bin/env node
/**
 * Import US Census cartographic boundary files (GENZ2024, 1:500k) into the
 * geo_boundaries table (migration 037) for exact service-area maps.
 *
 * Dependency-free: downloads the zips, unzips with the system `unzip`, parses the
 * .shp/.dbf itself and loads through `psql` (COPY of NDJSON into a temp table, then
 * INSERT ... SELECT with PostGIS validation and light simplification).
 *
 * Run: node scripts/geo/import-census-boundaries.mjs --help
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { normalizeGeoName } from '../../lib/utils/geo-name-key.mjs'

const BASE_URL = 'https://www2.census.gov/geo/tiger/GENZ2024/shp'
const SOURCE = 'census-genz2024-cb-500k'
const SIMPLIFY_TOLERANCE = 0.0001
const BATCH_RECORDS = 300
const BATCH_BYTES = 16 * 1024 * 1024
const ALL_KINDS = ['state', 'county', 'place', 'cousub']
const PRODUCTION_DATABASE = 'reentry_map'

const HELP = `Usage: node scripts/geo/import-census-boundaries.mjs --cache-dir DIR --database DB [options]

Downloads Census GENZ2024 500k cartographic boundaries, parses the shapefiles and
upserts them into geo_boundaries (apply migration 037 first).

Required:
  --cache-dir DIR      Directory for downloaded zips and unzipped shapefiles
  --database NAME      Target database (no default). Production "${PRODUCTION_DATABASE}" is refused
                       unless --allow-production is also given.

Options:
  --kinds LIST         Comma list of state,county,place,cousub (default: all)
  --dry-run            Download and parse, print counts, write nothing to the database
  --host HOST          psql host (default: local socket)
  --user USER          psql user (default: current user)
  --allow-production   Permit writing to the production database
  --help               Show this help

Files: ${ALL_KINDS.map((k) => `cb_2024_us_${k}_500k.zip`).join(', ')}
from ${BASE_URL}/
`

function parseArgs(argv) {
  const opts = { kinds: ALL_KINDS, dryRun: false, allowProduction: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const value = () => {
      const next = argv[++i]
      if (next === undefined || next.startsWith('--')) fail(`${arg} needs a value`)
      return next
    }
    if (arg === '--help' || arg === '-h') opts.help = true
    else if (arg === '--cache-dir') opts.cacheDir = resolve(value())
    else if (arg === '--database') opts.database = value()
    else if (arg === '--kinds')
      opts.kinds = value()
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean)
    else if (arg === '--dry-run') opts.dryRun = true
    else if (arg === '--host') opts.host = value()
    else if (arg === '--user') opts.user = value()
    else if (arg === '--allow-production') opts.allowProduction = true
    else fail(`Unknown argument: ${arg}`)
  }
  return opts
}

function fail(message) {
  console.error(`Error: ${message}\n`)
  console.error(HELP)
  process.exit(2)
}

// ---------------------------------------------------------------- shapefile / dbf

/** Parse a .dbf into an array of {FIELD: string} objects. */
export function readDbf(buffer, encoding = 'utf-8') {
  const recordCount = buffer.readUInt32LE(4)
  const headerLength = buffer.readUInt16LE(8)
  const recordLength = buffer.readUInt16LE(10)
  const fields = []
  for (let offset = 32; offset < headerLength - 1 && buffer[offset] !== 0x0d; offset += 32) {
    const name = buffer.toString('latin1', offset, offset + 11).replace(/\0.*$/, '')
    fields.push({ name, length: buffer[offset + 16] })
  }
  const decoder = new TextDecoder(encoding)
  const rows = []
  for (let r = 0; r < recordCount; r++) {
    let pos = headerLength + r * recordLength
    if (buffer[pos] === 0x2a) continue // deleted record
    pos += 1
    const row = {}
    for (const field of fields) {
      row[field.name] = decoder.decode(buffer.subarray(pos, pos + field.length)).trim()
      pos += field.length
    }
    rows.push(row)
  }
  return rows
}

/** Shoelace sum; positive means clockwise (the shapefile outer-ring orientation). */
function clockwiseArea(ring) {
  let sum = 0
  for (let i = 0, n = ring.length - 1; i < n; i++) {
    sum += (ring[i + 1][0] - ring[i][0]) * (ring[i + 1][1] + ring[i][1])
  }
  return sum / 2
}

function pointInRing(x, y, ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}

function ringBox(ring) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const [x, y] of ring) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (y < minY) minY = y
    if (y > maxY) maxY = y
  }
  return [minX, minY, maxX, maxY]
}

const round = (n) => Math.round(n * 1e6) / 1e6

/**
 * Turn shapefile rings into a GeoJSON MultiPolygon. Clockwise rings are outers,
 * counter-clockwise rings are holes assigned to the smallest outer containing them.
 * Returns { geometry, orphanHoles }.
 */
export function ringsToMultiPolygon(rings) {
  const outers = []
  const holes = []
  for (const ring of rings) {
    if (ring.length < 4) continue
    const area = clockwiseArea(ring)
    if (area === 0) continue
    if (area > 0) outers.push({ ring, area, box: ringBox(ring), holes: [] })
    else holes.push({ ring, box: ringBox(ring) })
  }
  let orphanHoles = 0
  for (const hole of holes) {
    const samples = []
    const step = Math.max(1, Math.floor(hole.ring.length / 8))
    for (let i = 0; i < hole.ring.length - 1; i += step) samples.push(hole.ring[i])
    let best = null
    for (const outer of outers) {
      if (
        hole.box[0] < outer.box[0] ||
        hole.box[1] < outer.box[1] ||
        hole.box[2] > outer.box[2] ||
        hole.box[3] > outer.box[3]
      ) {
        continue
      }
      let inside = 0
      for (const [x, y] of samples) if (pointInRing(x, y, outer.ring)) inside++
      if (inside * 2 > samples.length && (!best || outer.area < best.area)) best = outer
    }
    if (best) best.holes.push(hole.ring)
    else orphanHoles++
  }
  // RFC 7946 orientation: outer counter-clockwise, holes clockwise, 6 decimals.
  const out = (ring, wantClockwise) => {
    const points = ring.map(([x, y]) => [round(x), round(y)])
    return clockwiseArea(ring) > 0 === wantClockwise ? points : points.reverse()
  }
  const coordinates = outers.map((outer) => [
    out(outer.ring, false),
    ...outer.holes.map((hole) => out(hole, true)),
  ])
  return { geometry: { type: 'MultiPolygon', coordinates }, orphanHoles }
}

/** Yield one {rings} per .shp record, in file order (matches .dbf order). */
export function* readShp(buffer) {
  if (buffer.readInt32BE(0) !== 9994) throw new Error('Not a shapefile (bad magic number)')
  const shapeType = buffer.readInt32LE(32)
  if (shapeType !== 5) throw new Error(`Unsupported shape type ${shapeType}; expected polygon (5)`)
  let offset = 100
  while (offset + 8 <= buffer.length) {
    const contentBytes = buffer.readInt32BE(offset + 4) * 2
    const start = offset + 8
    offset = start + contentBytes
    const type = buffer.readInt32LE(start)
    if (type === 0) {
      yield { rings: [] }
      continue
    }
    if (type !== 5) throw new Error(`Unexpected record shape type ${type}`)
    const numParts = buffer.readInt32LE(start + 36)
    const numPoints = buffer.readInt32LE(start + 40)
    const partsAt = start + 44
    const pointsAt = partsAt + numParts * 4
    const parts = []
    for (let p = 0; p < numParts; p++) parts.push(buffer.readInt32LE(partsAt + p * 4))
    parts.push(numPoints)
    const rings = []
    for (let p = 0; p < numParts; p++) {
      const ring = []
      for (let i = parts[p]; i < parts[p + 1]; i++) {
        ring.push([
          buffer.readDoubleLE(pointsAt + i * 16),
          buffer.readDoubleLE(pointsAt + i * 16 + 8),
        ])
      }
      rings.push(ring)
    }
    yield { rings }
  }
}

// ---------------------------------------------------------------- download / unzip

async function ensureShapefile(cacheDir, kind) {
  const stem = `cb_2024_us_${kind}_500k`
  const zipPath = join(cacheDir, `${stem}.zip`)
  const dir = join(cacheDir, stem)
  if (existsSync(join(dir, `${stem}.shp`)) && existsSync(join(dir, `${stem}.dbf`))) {
    return { dir, stem, downloaded: false }
  }
  if (!existsSync(zipPath)) {
    const url = `${BASE_URL}/${stem}.zip`
    process.stdout.write(`  downloading ${url} ... `)
    const response = await fetch(url)
    if (!response.ok) throw new Error(`Download failed (${response.status}) for ${url}`)
    const bytes = Buffer.from(await response.arrayBuffer())
    writeFileSync(zipPath, bytes)
    console.log(`${(bytes.length / 1048576).toFixed(1)} MB`)
  }
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir)
  execFileSync('unzip', ['-q', '-o', zipPath, '-d', dir])
  return { dir, stem, downloaded: true }
}

function loadKind(dir, stem) {
  const cpgPath = join(dir, `${stem}.cpg`)
  let encoding = 'utf-8'
  if (existsSync(cpgPath)) {
    const cpg = readFileSync(cpgPath, 'utf8').trim().toUpperCase()
    if (cpg.includes('8859') || cpg.includes('1252') || cpg.includes('LATIN'))
      encoding = 'windows-1252'
  }
  const rows = readDbf(readFileSync(join(dir, `${stem}.dbf`)), encoding)
  const shapes = [...readShp(readFileSync(join(dir, `${stem}.shp`)))]
  if (rows.length !== shapes.length) {
    throw new Error(`${stem}: ${rows.length} dbf rows but ${shapes.length} shapes`)
  }
  return rows.map((row, i) => ({ row, rings: shapes[i].rings }))
}

// ---------------------------------------------------------------- database

function psqlArgs(opts) {
  const args = ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-d', opts.database]
  if (opts.host) args.push('-h', opts.host)
  if (opts.user) args.push('-U', opts.user)
  return args
}

function runPsql(opts, input, extraArgs = []) {
  return execFileSync('psql', [...psqlArgs(opts), ...extraArgs], {
    input,
    encoding: 'utf8',
    maxBuffer: 1 << 26,
  })
}

function flushBatch(opts, lines) {
  const script = `BEGIN;
CREATE TEMP TABLE _geo_stage (doc jsonb) ON COMMIT DROP;
COPY _geo_stage (doc) FROM STDIN WITH (FORMAT csv, DELIMITER E'\\x02', QUOTE E'\\x01');
${lines.join('\n')}
\\.
WITH shaped AS (
  SELECT doc,
         ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SimplifyPreserveTopology(
           ST_SetSRID(ST_GeomFromGeoJSON(doc->>'geometry'), 4326), ${SIMPLIFY_TOLERANCE})), 3)) AS g
  FROM _geo_stage
), ins AS (
  INSERT INTO geo_boundaries (geoid, kind, state_fips, state_abbr, name, name_lsad, name_key, land_area, geom, source)
  SELECT doc->>'geoid', doc->>'kind', doc->>'state_fips', doc->>'state_abbr', doc->>'name',
         doc->>'name_lsad', doc->>'name_key', (doc->>'land_area')::bigint, g, '${SOURCE}'
  FROM shaped WHERE g IS NOT NULL AND NOT ST_IsEmpty(g)
  ON CONFLICT (kind, geoid) DO UPDATE SET
    state_fips = EXCLUDED.state_fips, state_abbr = EXCLUDED.state_abbr, name = EXCLUDED.name,
    name_lsad = EXCLUDED.name_lsad, name_key = EXCLUDED.name_key, land_area = EXCLUDED.land_area,
    geom = EXCLUDED.geom, source = EXCLUDED.source
  RETURNING 1
)
SELECT 'upserted=' || (SELECT count(*) FROM ins) || ' empty=' || (SELECT count(*) FROM shaped WHERE g IS NULL OR ST_IsEmpty(g));
COMMIT;
`
  const out = runPsql(opts, script)
  const match = /upserted=(\d+) empty=(\d+)/.exec(out)
  if (!match) throw new Error(`Unexpected psql output: ${out.slice(0, 200)}`)
  return { upserted: Number(match[1]), empty: Number(match[2]) }
}

// ---------------------------------------------------------------- main

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) {
    console.log(HELP)
    return
  }
  if (!opts.cacheDir) fail('--cache-dir is required')
  if (!opts.database) fail('--database is required (no default)')
  const badKind = opts.kinds.find((k) => !ALL_KINDS.includes(k))
  if (badKind) fail(`Unknown kind "${badKind}". Choose from ${ALL_KINDS.join(', ')}`)
  if (!opts.dryRun && opts.database === PRODUCTION_DATABASE && !opts.allowProduction) {
    fail(
      `Refusing to write to production database "${PRODUCTION_DATABASE}" without --allow-production`
    )
  }

  const started = Date.now()
  mkdirSync(opts.cacheDir, { recursive: true })
  console.log(
    `${opts.dryRun ? 'DRY RUN: ' : ''}kinds=${opts.kinds.join(',')} database=${opts.database} cache=${opts.cacheDir}`
  )

  // The state file always loads first: it supplies STATEFP -> abbreviation for every kind.
  const needed = ['state', ...opts.kinds.filter((k) => k !== 'state')]
  const abbrByFips = new Map()
  const summary = []

  for (const kind of needed) {
    const t0 = Date.now()
    console.log(`[${kind}]`)
    const { dir, stem } = await ensureShapefile(opts.cacheDir, kind)
    const records = loadKind(dir, stem)
    if (kind === 'state') for (const { row } of records) abbrByFips.set(row.STATEFP, row.STUSPS)
    if (!opts.kinds.includes(kind)) continue

    let parsed = 0
    let skipped = 0
    let orphanHoles = 0
    let upserted = 0
    let empty = 0
    let pending = []
    let pendingBytes = 0
    const flush = () => {
      if (!pending.length) return
      if (!opts.dryRun) {
        const result = flushBatch(opts, pending)
        upserted += result.upserted
        empty += result.empty
      }
      pending = []
      pendingBytes = 0
    }

    for (const { row, rings } of records) {
      const { geometry, orphanHoles: orphans } = ringsToMultiPolygon(rings)
      orphanHoles += orphans
      if (!geometry.coordinates.length) {
        skipped++
        continue
      }
      const stateFips = row.STATEFP
      const abbr = kind === 'state' ? row.STUSPS : abbrByFips.get(stateFips)
      if (!abbr) {
        skipped++
        continue
      }
      const name = row.NAME
      const nameLsad = row.NAMELSAD || null
      const doc = {
        geoid: row.GEOID,
        kind,
        state_fips: stateFips,
        state_abbr: abbr,
        name,
        name_lsad: nameLsad,
        // counties are matched on name_lsad ("Pulaski County"); everything else on name
        name_key: normalizeGeoName(kind === 'county' ? nameLsad || name : name),
        land_area: row.ALAND ? Number(row.ALAND) : null,
        geometry,
      }
      const line = JSON.stringify(doc)
      parsed++
      pending.push(line)
      pendingBytes += line.length
      if (pending.length >= BATCH_RECORDS || pendingBytes >= BATCH_BYTES) flush()
    }
    flush()
    const seconds = ((Date.now() - t0) / 1000).toFixed(1)
    summary.push({ kind, parsed, skipped, orphanHoles, upserted, empty })
    console.log(
      `  parsed=${parsed} skipped=${skipped} orphan_holes=${orphanHoles}` +
        (opts.dryRun ? '' : ` upserted=${upserted} empty_after_simplify=${empty}`) +
        ` (${seconds}s)`
    )
  }

  console.log('\nPer-kind counts:')
  for (const s of summary)
    console.log(`  ${s.kind.padEnd(7)} ${String(s.parsed).padStart(6)} parsed`)

  if (!opts.dryRun) {
    const stats = runPsql(
      opts,
      `SELECT kind || ': ' || count(*) FROM geo_boundaries GROUP BY kind ORDER BY kind;
SELECT 'table size: ' || pg_size_pretty(pg_total_relation_size('geo_boundaries')) || ' (' || pg_total_relation_size('geo_boundaries') || ' bytes)';
`,
      ['-A', '-t']
    )
    console.log(
      `\nRows now in ${opts.database}.geo_boundaries:\n${stats.trim().replace(/^/gm, '  ')}`
    )
  }
  console.log(`\nDone in ${((Date.now() - started) / 1000).toFixed(1)}s`)
}

import { fileURLToPath } from 'node:url'
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}

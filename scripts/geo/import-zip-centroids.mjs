#!/usr/bin/env node
// Load Census 2024 Gazetteer ZIP Code Tabulation Areas into zip_centroids (migration 040),
// then label each ZIP with the town (or county) containing its interior point from
// geo_boundaries (load that first with import-census-boundaries.mjs).
//
// Usage: node scripts/geo/import-zip-centroids.mjs --cache-dir DIR --database NAME [--allow-production] [--dry-run]
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const SOURCE_URL =
  'https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_zcta_national.zip'
const SOURCE = 'census-gazetteer-2024-zcta'
const PRODUCTION_DATABASE = 'reentry_map'

function parseArgs(argv) {
  const opts = { allowProduction: false, dryRun: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') opts.help = true
    else if (arg === '--cache-dir') opts.cacheDir = argv[++i]
    else if (arg === '--database') opts.database = argv[++i]
    else if (arg === '--allow-production') opts.allowProduction = true
    else if (arg === '--dry-run') opts.dryRun = true
    else throw new Error(`Unknown option ${arg}. See --help.`)
  }
  return opts
}

const HELP = `Usage: node scripts/geo/import-zip-centroids.mjs --cache-dir DIR --database NAME [options]

Loads Census 2024 Gazetteer ZIP Code Tabulation Areas (about 33,800 ZIPs) into zip_centroids
(apply migration 040 first) and labels each with the town or county containing its point,
from geo_boundaries. Free public data; no API key.

Required:
  --cache-dir DIR      Where the downloaded file is kept
  --database NAME      Target database. Production "${PRODUCTION_DATABASE}" also needs --allow-production.
Options:
  --dry-run            Download and parse only; print the count
  --allow-production   Permit writing to the production database
  --help               Show this help`

export function parseGazetteer(text) {
  const lines = text.split(/\r?\n/).filter((line) => line.trim())
  const header = lines[0].split('\t').map((h) => h.trim())
  const zipCol = header.indexOf('GEOID')
  const latCol = header.indexOf('INTPTLAT')
  const lngCol = header.indexOf('INTPTLONG')
  if (zipCol < 0 || latCol < 0 || lngCol < 0)
    throw new Error('Unexpected Gazetteer header: ' + header.join(','))
  const rows = []
  for (const line of lines.slice(1)) {
    const cells = line.split('\t').map((c) => c.trim())
    const zip = cells[zipCol]
    const latitude = Number(cells[latCol])
    const longitude = Number(cells[lngCol])
    if (/^[0-9]{5}$/.test(zip) && Number.isFinite(latitude) && Number.isFinite(longitude)) {
      rows.push({ zip, latitude, longitude })
    }
  }
  return rows
}

function psql(database, sqlText, input) {
  const result = spawnSync('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-d', database, '-c', sqlText], {
    input,
    encoding: 'utf8',
  })
  if (result.status !== 0) throw new Error(`psql failed: ${result.stderr.trim()}`)
  return result.stdout
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) return console.log(HELP)
  if (!opts.cacheDir || !opts.database)
    throw new Error('--cache-dir and --database are required. See --help.')
  if (opts.database === PRODUCTION_DATABASE && !opts.allowProduction && !opts.dryRun)
    throw new Error(
      `Refusing to write to production database "${PRODUCTION_DATABASE}" without --allow-production`
    )

  mkdirSync(opts.cacheDir, { recursive: true })
  const zipPath = join(opts.cacheDir, '2024_Gaz_zcta_national.zip')
  if (!existsSync(zipPath)) {
    const response = await fetch(SOURCE_URL, {
      headers: { 'User-Agent': 'ReentryMap/1.0 (+https://reentrymap.org)' },
    })
    if (!response.ok) throw new Error(`Download failed: HTTP ${response.status}`)
    writeFileSync(zipPath, Buffer.from(await response.arrayBuffer()))
  }
  const extractDir = join(opts.cacheDir, 'gaz-zcta')
  mkdirSync(extractDir, { recursive: true })
  execFileSync('unzip', ['-o', '-q', zipPath, '-d', extractDir])
  const file = readdirSync(extractDir).find((name) => name.endsWith('.txt'))
  if (!file) throw new Error('No .txt file in the Gazetteer archive')
  const rows = parseGazetteer(readFileSync(join(extractDir, file), 'utf8'))
  console.log(`Parsed ${rows.length} ZIP codes`)
  if (opts.dryRun) return

  const csv = rows.map((r) => `${r.zip},${r.latitude},${r.longitude}`).join('\n') + '\n'
  // \copy needs psql's own parser: run the load as one script on stdin.
  const script = `BEGIN;
CREATE TEMP TABLE zip_load (zip text, latitude double precision, longitude double precision);
\\copy zip_load FROM STDIN WITH (FORMAT csv)
${csv}\\.
INSERT INTO zip_centroids (zip, latitude, longitude, source)
  SELECT zip, latitude, longitude, '${SOURCE}' FROM zip_load
  ON CONFLICT (zip) DO UPDATE SET latitude = EXCLUDED.latitude, longitude = EXCLUDED.longitude, source = EXCLUDED.source;
UPDATE zip_centroids z SET place_label = l.label, state_abbr = l.state_abbr
FROM (
  SELECT z2.zip, best.label, best.state_abbr
  FROM zip_centroids z2
  CROSS JOIN LATERAL (
    SELECT CASE WHEN g.kind = 'county' THEN COALESCE(g.name_lsad, g.name) ELSE g.name END || ', ' || g.state_abbr AS label,
           g.state_abbr
    FROM geo_boundaries g
    WHERE g.kind IN ('place', 'county')
      AND ST_Contains(g.geom, ST_SetSRID(ST_MakePoint(z2.longitude, z2.latitude), 4326))
    ORDER BY CASE g.kind WHEN 'place' THEN 0 ELSE 1 END
    LIMIT 1
  ) best
) l
WHERE z.zip = l.zip;
COMMIT;
`
  const result = spawnSync('psql', ['-X', '-v', 'ON_ERROR_STOP=1', '-d', opts.database], {
    input: script,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.status !== 0) throw new Error(`psql failed: ${result.stderr.trim()}`)
  console.log(
    psql(
      opts.database,
      'SELECT count(*) AS zips, count(place_label) AS labeled FROM zip_centroids'
    ).trim()
  )
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    console.error(error.message)
    process.exit(1)
  })
}

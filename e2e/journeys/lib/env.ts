/** Run settings shared by the fixtures, the reporter and the journeys. */
export const BASE_URL = (process.env.JOURNEY_BASE_URL || 'http://127.0.0.1:3009').replace(
  /\/+$/,
  ''
)
export const ORIGIN = new URL(BASE_URL).origin
const host = new URL(BASE_URL).hostname
/** Staging may be written to; everything else (production) is read-only. */
export const IS_STAGING = host === '127.0.0.1' || host === 'localhost' || host.includes('staging')
export const OUTPUT_DIR = process.env.JOURNEY_OUTPUT_DIR || '/tmp/journey-runs/unset'
/** OpenStreetMap tile requests allowed per test (tile usage policy: use lightly). */
export const OSM_TILE_CAP = 200

/** The five hosts that bill. A single request to any of them fails the run. */
export const GOOGLE_MAPS_PATTERN =
  /^https?:\/\/(maps\.googleapis\.com|maps\.gstatic\.com|places\.googleapis\.com)\//i
export const OSM_TILE_PATTERN = /^https?:\/\/[a-z]?\.?tile\.openstreetmap\.org\//i

/** Identifies this run in everything the writing journeys create ("QA journey <run id> ..."). */
export const RUN_ID = process.env.JOURNEY_RUN_ID || `manual${Date.now()}`
export const TEST_ACCOUNTS = {
  visitor: 'testuser@example.com',
  admin: 'admin@example.com',
} as const
export const DB_NAME = process.env.JOURNEY_DB || 'reentry_map_staging'

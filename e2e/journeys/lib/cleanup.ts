import { execFileSync } from 'node:child_process'
import { DB_NAME, IS_STAGING, RUN_ID, TEST_ACCOUNTS } from './env'
import { query } from './db'

/**
 * The only writing code in the suite. db.ts stays SELECT-only; this module deletes the rows a
 * journey run created and nothing else. It refuses to run unless the database is
 * reentry_map_staging and the base URL is staging.
 *
 * What it removes, for one marker (see runMarker) and the resource ids the test touched:
 *   - suggestions whose name carries the marker
 *   - listing reports (resource_updates) whose description carries the marker
 *   - reviews by the visitor test account whose text carries the marker
 *   - ratings and favorites of the visitor test account on the touched resources
 *     (tests choose resources where the account had none, so these are only ours)
 */
export const MARKER_PREFIX = 'QA journey'

/** Unique per run, journey and project so parallel workers never delete each other's rows. */
export const runMarker = (journey: string, project: string): string =>
  `${MARKER_PREFIX} ${RUN_ID} ${journey}-${project}`

export interface CleanupScope {
  marker: string
  /** Resources the test saved, rated or reviewed as the visitor account. */
  resourceIds?: string[]
}
export interface CleanupCounts {
  suggestions: number
  reports: number
  reviews: number
  ratings: number
  favorites: number
}

export function cleanupRun(scope: CleanupScope): CleanupCounts {
  if (DB_NAME !== 'reentry_map_staging') {
    throw new Error(`cleanup refuses to run on database "${DB_NAME}" (staging only)`)
  }
  if (!IS_STAGING) throw new Error('cleanup refuses to run unless the base URL is staging')
  if (!scope.marker.startsWith(`${MARKER_PREFIX} `)) {
    throw new Error('cleanup needs a "QA journey ..." marker')
  }
  const params = {
    marker: scope.marker,
    like: `${scope.marker.replace(/[\\%_]/g, '\\$&')}%`,
    email: TEST_ACCOUNTS.visitor,
    ids: scope.resourceIds ?? [],
  }
  // One transaction; the parameters arrive as a JSON document (:'p'), never by string splicing.
  const script = `
begin;
with u as (select id from users where email = (:'p'::json->>'email')),
rid as (select json_array_elements_text((:'p'::json->'ids')) ::uuid as id),
s as (delete from resource_suggestions where name like (:'p'::json->>'like') returning 1),
r as (delete from resource_updates where description like (:'p'::json->>'like') returning 1),
v as (delete from resource_reviews where user_id in (select id from u)
        and text like (:'p'::json->>'like') returning 1),
g as (delete from resource_ratings where user_id in (select id from u)
        and resource_id in (select id from rid) returning 1),
f as (delete from user_favorites where user_id in (select id from u)
        and resource_id in (select id from rid) returning 1)
select json_build_object('suggestions', (select count(*) from s), 'reports', (select count(*) from r),
  'reviews', (select count(*) from v), 'ratings', (select count(*) from g),
  'favorites', (select count(*) from f));
commit;
`
  const out = execFileSync(
    'psql',
    [
      '-X',
      '-q',
      '-At',
      '-v',
      'ON_ERROR_STOP=1',
      '-v',
      `p=${JSON.stringify(params)}`,
      '-f',
      '-',
      'reentry_map_staging',
    ],
    { input: script, encoding: 'utf8' }
  )
  const line = out
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.startsWith('{'))
  return JSON.parse(line || '{}') as CleanupCounts
}

/** Rows still carrying any "QA journey" marker (SELECT only), for the end-of-run check. */
export function leftoverCount(): number {
  const n = (sql: string) => Number(query<{ n: number }>(sql)[0].n)
  return (
    n(`select count(*) n from resource_suggestions where name like 'QA journey%'`) +
    n(`select count(*) n from resource_updates where description like 'QA journey%'`) +
    n(`select count(*) n from resource_reviews where text like 'QA journey%'`)
  )
}

import { query, RESOURCE_COLUMNS, type DbResource } from './db'
import { TEST_ACCOUNTS } from './env'

/** SELECT-only helpers for the signed-in journeys (J9, J10, J14). */

/**
 * Listings the visitor account has not saved, rated or reviewed, so anything the run adds to them
 * (and cleanup removes) is the run's own. Same stable pick as the golden listings.
 */
export function freshListings(count: number, skip = 0): DbResource[] {
  return query<DbResource>(
    `select ${RESOURCE_COLUMNS} from resources r
      where status = 'active' and address_type = 'physical' and name is not null and city is not null
        and state is not null and phone is not null
        and name in (select name from resources where status = 'active' group by name having count(*) = 1)
        and not exists (select 1 from user_favorites f join users u on u.id = f.user_id
                         where f.resource_id = r.id and u.email = (:'p'::json->>'email'))
        and not exists (select 1 from resource_ratings f join users u on u.id = f.user_id
                         where f.resource_id = r.id and u.email = (:'p'::json->>'email'))
        and not exists (select 1 from resource_reviews f join users u on u.id = f.user_id
                         where f.resource_id = r.id and u.email = (:'p'::json->>'email'))
      order by md5(id::text) offset ${Number(skip)} limit ${Number(count)}`,
    { email: TEST_ACCOUNTS.visitor }
  )
}

const one = (sql: string, email: string) => Number(query<{ n: number }>(sql, { email })[0]?.n ?? 0)

export interface AccountCounts {
  favorites: number
  reviews: number
  ratings: number
}
export function accountCounts(email: string = TEST_ACCOUNTS.visitor): AccountCounts {
  const q = (t: string) =>
    one(
      `select count(*) n from ${t} x join users u on u.id = x.user_id where u.email = (:'p'::json->>'email')`,
      email
    )
  return {
    favorites: q('user_favorites'),
    reviews: q('resource_reviews'),
    ratings: q('resource_ratings'),
  }
}

export function favoriteIds(email: string = TEST_ACCOUNTS.visitor): string[] {
  return query<{ resource_id: string }>(
    `select f.resource_id from user_favorites f join users u on u.id = f.user_id where u.email = (:'p'::json->>'email')`,
    { email }
  ).map((r) => r.resource_id)
}

export function ratingOf(resourceId: string, email: string = TEST_ACCOUNTS.visitor): number | null {
  return (
    query<{ rating: number }>(
      `select x.rating from resource_ratings x join users u on u.id = x.user_id
        where u.email = (:'p'::json->>'email') and x.resource_id = (:'p'::json->>'id')::uuid`,
      { email, id: resourceId }
    )[0]?.rating ?? null
  )
}

export interface ReviewRow {
  id: string
  rating: number
  text: string | null
  pros: string[] | null
  cons: string[] | null
  tips: string | null
  status: string | null
}
export function reviewOf(resourceId: string, email: string = TEST_ACCOUNTS.visitor): ReviewRow[] {
  return query<ReviewRow>(
    `select x.id, x.rating, x.text, x.pros, x.cons, x.tips, x.status from resource_reviews x
       join users u on u.id = x.user_id
      where u.email = (:'p'::json->>'email') and x.resource_id = (:'p'::json->>'id')::uuid`,
    { email, id: resourceId }
  )
}

export interface ReportRow {
  id: string
  resource_id: string
  update_type: string
  description: string | null
  new_value: string | null
  status: string | null
  reported_by: string | null
}
export function reportsWithMarker(marker: string): ReportRow[] {
  return query<ReportRow>(
    `select id, resource_id, update_type, description, new_value, status, reported_by
       from resource_updates where description like (:'p'::json->>'m') || '%' order by created_at`,
    { m: marker }
  )
}

export interface SuggestionRow {
  id: string
  name: string
  category: string | null
  primary_category: string | null
  address: string | null
  phone: string | null
  email: string | null
  website: string | null
  description: string | null
  hours: unknown
  hours_type: string | null
  latitude: number | null
  longitude: number | null
  reason: string | null
  status: string | null
  suggested_by: string | null
  suggester_email: string | null
}
export function suggestionsWithMarker(marker: string): SuggestionRow[] {
  return query<SuggestionRow>(
    `select s.id, s.name, s.category, s.primary_category, s.address, s.phone, s.email, s.website,
            s.description, s.hours, jsonb_typeof(s.hours) hours_type, s.latitude, s.longitude, s.reason,
            s.status, s.suggested_by, u.email suggester_email
       from resource_suggestions s left join users u on u.id = s.suggested_by
      where s.name like (:'p'::json->>'m') || '%' order by s.created_at`,
    { m: marker }
  )
}

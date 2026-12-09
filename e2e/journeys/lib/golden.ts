import { query, RESOURCE_COLUMNS, type DbResource } from './db'

/**
 * Golden listings are chosen by trait at run time from the app's own database copy,
 * never by hard-coded id. Names are unique among active listings so pages can be matched
 * by their H1. The pick is stable (ordered by a hash) so repeat runs see the same listings.
 */
const base = `status = 'active' and name is not null and city is not null and state is not null
  and name in (select name from resources where status = 'active' group by name having count(*) = 1)`

function pick(where: string): DbResource | undefined {
  return query<DbResource>(
    `select ${RESOURCE_COLUMNS} from resources where ${base} and ${where} order by md5(id::text) limit 1`
  )[0]
}

export interface Golden {
  physicalHours?: DbResource
  physicalNoHours?: DbResource
  appointment?: DbResource
  reentry?: DbResource
  restricted?: DbResource
  email?: DbResource
  documents?: DbResource
  spanish?: DbResource
  regional?: DbResource
  hotline?: DbResource
  confidential?: DbResource
  mobile?: DbResource
  online?: DbResource
  unrestricted?: DbResource
}

let cache: Golden | undefined
export function golden(): Golden {
  if (cache) return cache
  const phys = `address_type = 'physical' and latitude is not null and phone is not null and website is not null`
  cache = {
    physicalHours: pick(
      `${phys} and jsonb_typeof(hours) = 'object' and (select count(*) from jsonb_object_keys(hours)) >= 5`
    ),
    physicalNoHours: pick(`${phys} and hours is null`),
    appointment: pick(`${phys} and appointment_required is true`),
    reentry: pick(`${phys} and reentry_focused is true`),
    restricted: pick(`${phys} and record_restrictions is not null and record_restrictions <> ''`),
    unrestricted: pick(
      `${phys} and reentry_focused is false and (record_restrictions is null or record_restrictions = '')`
    ),
    email: pick(`${phys} and email is not null and email <> ''`),
    documents: pick(`${phys} and coalesce(array_length(required_documents, 1), 0) > 0`),
    spanish: pick(`${phys} and 'Spanish' = any(languages)`),
    regional: pick(`address_type = 'regional' and service_area is not null and phone is not null`),
    hotline: pick(`address_type = 'hotline' and service_area is not null and phone is not null`),
    confidential: pick(`address_type = 'confidential'`),
    mobile: pick(`address_type = 'mobile' and service_area is not null`),
    online: pick(`address_type = 'online' and service_area is not null`),
  }
  return cache
}

/** Listings with a trait inside a place, e.g. record-restricted housing near a city. */
export function restrictedHousingCity(): { city: string; state: string } | undefined {
  return query<{ city: string; state: string }>(
    `select city, state from resources where status = 'active' and address_type = 'physical'
       and 'housing' = any(categories) and record_restrictions is not null and record_restrictions <> ''
     group by 1, 2 order by count(*) desc limit 1`
  )[0]
}

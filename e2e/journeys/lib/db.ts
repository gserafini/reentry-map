import { execFileSync } from 'node:child_process'

/**
 * Read-only query helper for expected values. SELECT/WITH only, one statement, and the
 * session is forced read-only. Parameters go in as a JSON document (:'p'), never by string.
 */
export function query<T = Record<string, unknown>>(sql: string, params: unknown = null): T[] {
  const text = sql.trim().replace(/;\s*$/, '')
  if (!/^(select|with)\b/i.test(text) || text.includes(';')) {
    throw new Error('db.query accepts a single SELECT statement only')
  }
  const script = `select coalesce(json_agg(t), '[]'::json) from (${text}) t;\n`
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
      process.env.JOURNEY_DB || 'reentry_map_staging',
    ],
    {
      input: script,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      env: { ...process.env, PGOPTIONS: '-c default_transaction_read_only=on' },
    }
  )
  return JSON.parse(out.trim() || '[]') as T[]
}

export interface DbResource {
  id: string
  name: string
  slug: string | null
  description: string | null
  services_offered: string[] | null
  phone: string | null
  email: string | null
  website: string | null
  address: string
  city: string | null
  state: string | null
  zip: string | null
  latitude: number | null
  longitude: number | null
  address_type: string | null
  service_area: { type?: string; values?: string[]; name?: string } | null
  hours: Record<string, string> | string | null
  timezone: string | null
  primary_category: string
  categories: string[] | null
  tags: string[] | null
  eligibility_requirements: string | null
  appointment_required: boolean | null
  required_documents: string[] | null
  fees: string | null
  languages: string[] | null
  record_restrictions: string | null
  reentry_focused: boolean
  last_verified_at: string | null
  verified_date: string | null
  ai_last_verified: string | null
  status: string
}

export const RESOURCE_COLUMNS = `id, name, slug, description, services_offered, phone, email, website, address, city, state, zip,
  latitude, longitude, address_type, service_area, hours, timezone, primary_category, categories, tags,
  eligibility_requirements, appointment_required, required_documents, fees, languages, record_restrictions,
  reentry_focused, last_verified_at, verified_date, ai_last_verified, status`

export function resourceById(id: string): DbResource | undefined {
  return query<DbResource>(
    `select ${RESOURCE_COLUMNS} from resources where id = (:'p'::json->>0)::uuid`,
    [id]
  )[0]
}

export function resourcesByNames(names: string[]): DbResource[] {
  if (!names.length) return []
  return query<DbResource>(
    `select ${RESOURCE_COLUMNS} from resources where status = 'active' and name in (select json_array_elements_text(:'p'::json))`,
    names
  )
}

export function activeCount(): number {
  return Number(
    query<{ n: number }>(`select count(*) n from resources where status = 'active'`)[0].n
  )
}

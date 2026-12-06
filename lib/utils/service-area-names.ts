/**
 * Pure parsing of a resource's service_area into boundary lookups.
 * Only values that name a state, county (or county equivalent) or city are turned
 * into lookups; anything vague ("Greater Puget Sound") is returned as unparsed so
 * callers never draw a guessed shape.
 */
import { normalizeGeoName } from './geo-name-key.mjs'

export { normalizeGeoName }

export type ServiceAreaLookupKind = 'state' | 'county' | 'place-or-cousub'

export interface ServiceAreaLookup {
  raw: string
  kind: ServiceAreaLookupKind
  /** Census-style display name: county name_lsad, place name, or state name. */
  name: string
  /** normalizeGeoName(name) */
  nameKey: string
  /** Two-letter state abbreviation. */
  state: string
}

export interface ParsedServiceArea {
  lookups: ServiceAreaLookup[]
  nationwide: boolean
  unparsed: string[]
}

export const US_STATE_NAMES: Record<string, string> = {
  AL: 'Alabama',
  AK: 'Alaska',
  AZ: 'Arizona',
  AR: 'Arkansas',
  CA: 'California',
  CO: 'Colorado',
  CT: 'Connecticut',
  DE: 'Delaware',
  DC: 'District of Columbia',
  FL: 'Florida',
  GA: 'Georgia',
  HI: 'Hawaii',
  ID: 'Idaho',
  IL: 'Illinois',
  IN: 'Indiana',
  IA: 'Iowa',
  KS: 'Kansas',
  KY: 'Kentucky',
  LA: 'Louisiana',
  ME: 'Maine',
  MD: 'Maryland',
  MA: 'Massachusetts',
  MI: 'Michigan',
  MN: 'Minnesota',
  MS: 'Mississippi',
  MO: 'Missouri',
  MT: 'Montana',
  NE: 'Nebraska',
  NV: 'Nevada',
  NH: 'New Hampshire',
  NJ: 'New Jersey',
  NM: 'New Mexico',
  NY: 'New York',
  NC: 'North Carolina',
  ND: 'North Dakota',
  OH: 'Ohio',
  OK: 'Oklahoma',
  OR: 'Oregon',
  PA: 'Pennsylvania',
  RI: 'Rhode Island',
  SC: 'South Carolina',
  SD: 'South Dakota',
  TN: 'Tennessee',
  TX: 'Texas',
  UT: 'Utah',
  VT: 'Vermont',
  VA: 'Virginia',
  WA: 'Washington',
  WV: 'West Virginia',
  WI: 'Wisconsin',
  WY: 'Wyoming',
  PR: 'Puerto Rico',
  GU: 'Guam',
  VI: 'United States Virgin Islands',
  AS: 'American Samoa',
  MP: 'Commonwealth of the Northern Mariana Islands',
}

const STATE_ABBR_BY_KEY: Map<string, string> = new Map(
  Object.entries(US_STATE_NAMES).map(([abbr, name]) => [normalizeGeoName(name), abbr])
)
STATE_ABBR_BY_KEY.set('virgin islands', 'VI')
STATE_ABBR_BY_KEY.set('northern mariana islands', 'MP')
STATE_ABBR_BY_KEY.set('washington dc', 'DC')

const NATIONWIDE_KEYS = new Set([
  'united states',
  'united states of america',
  'usa',
  'us',
  'nationwide',
])

// County equivalents. "city" is only the lowercase Census LSAD for independent cities
// ("St. Louis city"), so it is case-sensitive; "Garden City" is not a county.
const COUNTY_SUFFIX =
  /^(.+?)\s+(County|Parish|Borough|Census Area|Municipality|City and Borough)\s*(?:,\s*([A-Za-z .]+?))?\s*$/i
const INDEPENDENT_CITY = /^(.+?)\s+(city)\s*(?:,\s*([A-Za-z .]+?))?\s*$/
// In city-typed areas only the unambiguous suffixes count as counties.
const STRICT_COUNTY_SUFFIX = /^(.+?)\s+(County|Parish)\s*(?:,\s*([A-Za-z .]+?))?\s*$/i

const SUFFIX_DISPLAY: Record<string, string> = {
  county: 'County',
  parish: 'Parish',
  borough: 'Borough',
  'census area': 'Census Area',
  municipality: 'Municipality',
  'city and borough': 'City and Borough',
  city: 'city',
}

export function stateAbbrFromText(value: string | null | undefined): string | null {
  const text = (value ?? '').trim()
  if (!text) return null
  const upper = text.toUpperCase()
  if (/^[A-Z]{2}$/.test(upper) && US_STATE_NAMES[upper]) return upper
  return STATE_ABBR_BY_KEY.get(normalizeGeoName(text)) ?? null
}

function parseCounty(
  value: string,
  allowEquivalents: boolean,
  fallbackState: string | null
): ServiceAreaLookup | null | 'no-state' {
  const match =
    (allowEquivalents ? COUNTY_SUFFIX.exec(value) : STRICT_COUNTY_SUFFIX.exec(value)) ??
    (allowEquivalents ? INDEPENDENT_CITY.exec(value) : null)
  if (!match) return null
  const [, base, suffix, statePart] = match
  let state = fallbackState
  if (statePart) {
    const parsed = stateAbbrFromText(statePart)
    if (!parsed) return null
    state = parsed
  }
  if (!state) return 'no-state'
  const name = `${base.trim()} ${SUFFIX_DISPLAY[suffix.toLowerCase()] ?? suffix}`
  return { raw: value, kind: 'county', name, nameKey: normalizeGeoName(name), state }
}

function parseCity(value: string, fallbackState: string | null): ServiceAreaLookup | null {
  // "Name, ST" or bare "Name".
  const comma = value.lastIndexOf(',')
  let name = value
  let state = fallbackState
  if (comma > 0) {
    const parsed = stateAbbrFromText(value.slice(comma + 1))
    if (!parsed) return null
    name = value.slice(0, comma)
    state = parsed
  }
  name = name.trim()
  if (!name || !state) return null
  return { raw: value, kind: 'place-or-cousub', name, nameKey: normalizeGeoName(name), state }
}

export function parseServiceArea(
  serviceArea: unknown,
  resourceState: string | null | undefined
): ParsedServiceArea {
  const result: ParsedServiceArea = { lookups: [], nationwide: false, unparsed: [] }
  if (!serviceArea || typeof serviceArea !== 'object') return result

  const { type, values } = serviceArea as { type?: unknown; values?: unknown }
  const areaType = typeof type === 'string' ? type.trim().toLowerCase() : ''
  const fallbackState = stateAbbrFromText(resourceState)
  const list = Array.isArray(values) ? values : []

  if (areaType === 'nationwide') result.nationwide = true

  const seen = new Set<string>()

  if (areaType === 'statewide' && list.length === 0 && fallbackState) {
    result.lookups.push({
      raw: fallbackState,
      kind: 'state',
      name: US_STATE_NAMES[fallbackState],
      nameKey: normalizeGeoName(US_STATE_NAMES[fallbackState]),
      state: fallbackState,
    })
    return result
  }

  for (const entry of list) {
    if (typeof entry !== 'string') continue
    const value = entry.trim()
    if (!value || seen.has(value)) continue
    seen.add(value)

    if (NATIONWIDE_KEYS.has(normalizeGeoName(value))) {
      result.nationwide = true
      continue
    }
    if (areaType === 'nationwide') continue

    const isCityType = areaType === 'city'
    const county = parseCounty(value, !isCityType, fallbackState)
    if (county === 'no-state') {
      result.unparsed.push(value)
      continue
    }
    if (county) {
      result.lookups.push(county)
      continue
    }

    if (isCityType) {
      const place = parseCity(value, fallbackState)
      if (place) result.lookups.push(place)
      else result.unparsed.push(value)
      continue
    }

    const stateAbbr = stateAbbrFromText(value)
    if (stateAbbr) {
      const name = US_STATE_NAMES[stateAbbr]
      result.lookups.push({
        raw: value,
        kind: 'state',
        name,
        nameKey: normalizeGeoName(name),
        state: stateAbbr,
      })
      continue
    }

    result.unparsed.push(value)
  }

  return result
}

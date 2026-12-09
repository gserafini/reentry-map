import type { DbResource } from './db'

const CATEGORY_LABELS: Record<string, string> = {
  employment: 'Employment',
  housing: 'Housing',
  food: 'Food',
  clothing: 'Clothing',
  healthcare: 'Healthcare',
  'mental-health': 'Mental Health',
  'substance-abuse': 'Substance Abuse Treatment',
  'legal-aid': 'Legal Aid',
  transportation: 'Transportation',
  'id-documents': 'ID Documents',
  education: 'Education',
  'faith-based': 'Faith-Based',
  'general-support': 'General Support',
}
export const categoryLabel = (key: string): string => CATEGORY_LABELS[key] ?? key

export const norm = (value = ''): string => value.replace(/\s+/g, ' ').trim()
export const digits = (value = ''): string => {
  const d = value.replace(/\D/g, '')
  return d.length === 11 && d[0] === '1' ? d.slice(1) : d
}

/** Copy of the app's listing URL rule: /{state}/{city}/{slug}, or /r/{id} without a city. */
export function listingPath(
  r: Pick<DbResource, 'id' | 'name' | 'city' | 'state' | 'slug'>
): string {
  if (!r.city || !r.state) return `/r/${r.id}`
  const stored = r.slug
  const slug =
    stored &&
    /^[a-z0-9][a-z0-9-]*--[0-9a-f-]{36}$/.test(stored) &&
    stored.endsWith(`--${r.id.toLowerCase()}`)
      ? stored
      : r.name
          .toLowerCase()
          .replace(/[^a-z0-9\s-]/g, '')
          .replace(/\s+/g, '-')
          .replace(/-+/g, '-')
          .trim()
          .slice(0, 100)
  return `/${r.state.toLowerCase()}/${r.city.toLowerCase().replace(/\s+/g, '-')}/${slug}`
}

export function haversineMiles(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = (x: number) => (x * Math.PI) / 180
  const a =
    Math.sin(rad(lat2 - lat1) / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2
  return 3958.8 * 2 * Math.asin(Math.sqrt(a))
}

/** Heading the app shows for a non-physical listing (copy of getServiceAreaHeading). */
export function serviceAreaHeading(
  r: Pick<DbResource, 'address_type' | 'service_area'>
): string | null {
  const type = (r.address_type || 'physical').toLowerCase()
  if (type === 'physical') return null
  if (type === 'confidential') return 'Confidential location'
  const areaType = (r.service_area?.type || '').toLowerCase()
  switch (areaType) {
    case 'statewide':
      return 'Statewide resource'
    case 'nationwide':
      return 'Nationwide resource'
    case 'county':
      return 'Countywide resource'
    case 'city':
      return 'Citywide resource'
    default:
      return type === 'online'
        ? 'Online resource'
        : type === 'mobile'
          ? 'Mobile resource'
          : type === 'hotline'
            ? 'Hotline'
            : 'Regional resource'
  }
}

export function isWideArea(r: Pick<DbResource, 'service_area'>): boolean {
  const t = (r.service_area?.type || '').toLowerCase()
  return t === 'statewide' || t === 'nationwide'
}

export const BENICIA = { lat: 38.06517305670829, lng: -122.1601538539035, name: 'Benicia, CA' }
export const benicia = (extra = ''): string =>
  `/resources?lat=${BENICIA.lat}&lng=${BENICIA.lng}&distance=25&locationName=${encodeURIComponent(BENICIA.name)}${extra}`

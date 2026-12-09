/**
 * Lean, machine-readable listings for AI agents and other programs (I059).
 *
 * The same facts the listing page shows, in a small JSON or Markdown document, so an assistant
 * answering "where can my brother get an ID in Benicia?" can read one listing in a few KB instead
 * of a ~170 KB page. Only public listing fields are included: no provenance, review notes or
 * account data. Confidential listings never carry a location, even if a record holds one (B119).
 */
import type { Resource } from '@/lib/types/database'
import { getResourceUrl } from '@/lib/utils/resource-url'
import { safeHttpUrl } from '@/lib/utils/safe-url'
import {
  getResourceAddressType,
  getResourceServiceArea,
  getServiceAreaHeading,
  getServiceAreaSummary,
} from '@/lib/utils/resource-location'

export const PUBLIC_SITE = 'https://reentrymap.org'
export const LISTING_CAVEAT =
  'Availability, hours and eligibility can change. Contact the organization before traveling.'
const SOURCE = `Reentry Map (${PUBLIC_SITE}). How listings are checked: ${PUBLIC_SITE}/methodology`
const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday']

export interface PublicListing {
  id: string
  name: string
  url: string
  shortUrl: string
  primaryCategory: string | null
  categories: string[]
  description: string | null
  servicesOffered: string[]
  location: {
    type: string
    address: string | null
    city: string | null
    state: string | null
    zip: string | null
    point: { latitude: number; longitude: number } | null
    serviceArea: { type: string; values: string[] } | null
    summary: string | null
  }
  contact: { phone: string | null; email: string | null; website: string | null }
  hours: { byDay: Record<string, string> | null; text: string | null; confirmed: boolean }
  appointmentRequired: boolean | null
  eligibility: string | null
  requiredDocuments: string[]
  fees: string | null
  recordRestrictions: string | null
  builtForPeopleWithRecords: boolean
  languages: string[]
  lastReviewed: string | null
  checkType: 'reviewed' | 'automated' | 'unavailable'
  caveat: string
  source: string
}

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null
const strings = (value: unknown): string[] =>
  Array.isArray(value)
    ? value
        .filter((item): item is string => typeof item === 'string' && item.trim() !== '')
        .map((item) => item.trim())
    : []

export function absoluteListingUrl(resource: Resource): string {
  const path = getResourceUrl(resource)
  return path.startsWith('http') ? path : `${PUBLIC_SITE}${path}`
}

/** Hours by day in weekday order (as the page lists them), free text, or none. */
function publicHours(hours: unknown): PublicListing['hours'] {
  if (typeof hours === 'string') {
    const value = hours.trim()
    return { byDay: null, text: value || null, confirmed: Boolean(value) }
  }
  if (!hours || typeof hours !== 'object' || Array.isArray(hours)) {
    return { byDay: null, text: null, confirmed: false }
  }
  const rank = (day: string) => {
    const index = WEEKDAYS.indexOf(day.toLowerCase())
    return index === -1 ? WEEKDAYS.length : index
  }
  const entries = Object.entries(hours as Record<string, unknown>)
    .filter(([, value]) => typeof value === 'string' && value.trim())
    .sort(([a], [b]) => rank(a) - rank(b))
  if (!entries.length) return { byDay: null, text: null, confirmed: false }
  return {
    byDay: Object.fromEntries(entries.map(([day, value]) => [day, (value as string).trim()])),
    text: null,
    confirmed: true,
  }
}

/** The review date as the page shows it (listing timezone), as YYYY-MM-DD. The database driver
 * returns timestamps as Date objects; strings are accepted too (found by journey J15). */
function reviewDate(resource: Resource): string | null {
  const candidates: Array<[unknown, string]> = [
    [resource.last_verified_at, resource.timezone || 'UTC'],
    [resource.verified_date, 'UTC'],
  ]
  for (const [value, timeZone] of candidates) {
    if (!(value instanceof Date) && (typeof value !== 'string' || !value)) continue
    const date = value instanceof Date ? value : new Date(value)
    if (Number.isNaN(date.getTime())) continue
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(date)
    } catch {
      return date.toISOString().slice(0, 10)
    }
  }
  return null
}

export function buildPublicListing(resource: Resource): PublicListing {
  const addressType = getResourceAddressType(resource)
  const physical = addressType === 'physical'
  const confidential = addressType === 'confidential'
  const serviceArea = getResourceServiceArea(resource)
  const hasPoint =
    physical &&
    typeof resource.latitude === 'number' &&
    typeof resource.longitude === 'number' &&
    Number.isFinite(resource.latitude) &&
    Number.isFinite(resource.longitude)
  const automated = Boolean(resource.ai_last_verified)
  const reviewed = automated ? null : reviewDate(resource)
  const summary = physical
    ? null
    : [getServiceAreaHeading(resource), getServiceAreaSummary(resource)]
        .filter(Boolean)
        .join(' · ') || null

  return {
    id: resource.id,
    name: resource.name,
    url: absoluteListingUrl(resource),
    shortUrl: `${PUBLIC_SITE}/r/${resource.id}`,
    primaryCategory: text(resource.primary_category),
    categories: strings(resource.categories),
    description: text(resource.description),
    servicesOffered: strings(resource.services_offered),
    location: {
      type: addressType,
      address: physical ? text(resource.address) : null,
      city: text(resource.city),
      state: text(resource.state),
      zip: confidential ? null : text(resource.zip),
      point: hasPoint
        ? { latitude: resource.latitude as number, longitude: resource.longitude as number }
        : null,
      serviceArea: serviceArea ? { type: serviceArea.type, values: [...serviceArea.values] } : null,
      summary,
    },
    contact: {
      phone: text(resource.phone),
      email: text(resource.email),
      website: safeHttpUrl(resource.website),
    },
    hours: publicHours(resource.hours),
    appointmentRequired:
      typeof resource.appointment_required === 'boolean' ? resource.appointment_required : null,
    eligibility: text(resource.eligibility_requirements),
    requiredDocuments: strings(resource.required_documents),
    fees: text(resource.fees),
    recordRestrictions: text(resource.record_restrictions),
    builtForPeopleWithRecords: resource.reentry_focused === true,
    // languages is a real column the generated Resource type predates.
    languages: strings((resource as Resource & { languages?: unknown }).languages),
    lastReviewed: reviewed,
    checkType: automated ? 'automated' : reviewed ? 'reviewed' : 'unavailable',
    caveat: LISTING_CAVEAT,
    source: SOURCE,
  }
}

const title = (day: string) => day.charAt(0).toUpperCase() + day.slice(1)

export function publicListingMarkdown(listing: PublicListing): string {
  const lines = [`# ${listing.name}`, '', `Listing: ${listing.url}`]
  const loc = listing.location
  if (loc.address)
    lines.push(`Address: ${[loc.address, loc.city, loc.state, loc.zip].filter(Boolean).join(', ')}`)
  else if (loc.summary) lines.push(`Location: ${loc.summary}`)
  if (listing.contact.phone) lines.push(`Phone: ${listing.contact.phone}`)
  if (listing.contact.email) lines.push(`Email: ${listing.contact.email}`)
  if (listing.contact.website) lines.push(`Website: ${listing.contact.website}`)
  if (listing.categories.length) lines.push(`Categories: ${listing.categories.join(', ')}`)
  if (listing.description) lines.push('', listing.description)
  if (listing.servicesOffered.length)
    lines.push('', '## Services', ...listing.servicesOffered.map((s) => `- ${s}`))
  lines.push('', '## Hours')
  if (listing.hours.byDay)
    lines.push(
      ...Object.entries(listing.hours.byDay).map(([day, value]) => `- ${title(day)}: ${value}`)
    )
  else lines.push(listing.hours.text || 'Hours have not been confirmed. Contact before visiting.')
  lines.push('', '## Before you go')
  lines.push(
    listing.appointmentRequired
      ? '- Appointment required. Contact this organization to arrange a visit.'
      : '- Ask about appointments, eligibility, and availability before visiting.'
  )
  if (listing.eligibility) lines.push(`- Who can use this service: ${listing.eligibility}`)
  if (listing.recordRestrictions)
    lines.push(`- Record-related restrictions: ${listing.recordRestrictions}`)
  if (listing.fees) lines.push(`- Cost and fees: ${listing.fees}`)
  if (listing.requiredDocuments.length)
    lines.push(`- Documents to bring: ${listing.requiredDocuments.join('; ')}`)
  if (listing.languages.length) lines.push(`- Languages: ${listing.languages.join(', ')}`)
  if (listing.builtForPeopleWithRecords) lines.push('- Built for people with records.')
  lines.push(
    '',
    listing.lastReviewed
      ? `Listing reviewed ${listing.lastReviewed}. ${listing.caveat}`
      : listing.caveat,
    '',
    `Source: ${listing.source}`
  )
  return lines.join('\n') + '\n'
}

const TIME = /^(\d{1,2})(?::(\d{2}))?\s*([AaPp])\.?[Mm]\.?$/
function to24h(value: string): string | null {
  const match = value.trim().match(TIME)
  if (!match) return null
  let hour = Number(match[1]) % 12
  if (match[3].toLowerCase() === 'p') hour += 12
  const minute = match[2] ?? '00'
  if (hour > 23 || Number(minute) > 59) return null
  return `${String(hour).padStart(2, '0')}:${minute}`
}

/**
 * schema.org opening hours, only when every day is a plain range ("9:00 AM - 5:00 PM") or "Closed".
 * Anything else ("By appointment", "24/7", two ranges) returns null rather than a guessed schedule.
 */
export function simpleOpeningHours(hours: unknown): Array<Record<string, string>> | null {
  if (!hours || typeof hours !== 'object' || Array.isArray(hours)) return null
  const specs: Array<Record<string, string>> = []
  const entries = Object.entries(hours as Record<string, unknown>)
  if (!entries.length) return null
  for (const [day, value] of entries) {
    if (!WEEKDAYS.includes(day.toLowerCase()) || typeof value !== 'string') return null
    if (/^closed$/i.test(value.trim())) continue
    const parts = value.split(/\s*[-–—]\s*|\s+to\s+/i)
    if (parts.length !== 2) return null
    const opens = to24h(parts[0])
    const closes = to24h(parts[1])
    if (!opens || !closes) return null
    specs.push({
      '@type': 'OpeningHoursSpecification',
      dayOfWeek: `https://schema.org/${title(day.toLowerCase())}`,
      opens,
      closes,
    })
  }
  const rank = (spec: Record<string, string>) =>
    WEEKDAYS.indexOf(spec.dayOfWeek.split('/').pop()!.toLowerCase())
  return specs.length ? specs.sort((a, b) => rank(a) - rank(b)) : null
}

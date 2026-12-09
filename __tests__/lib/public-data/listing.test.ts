import { describe, expect, it } from 'vitest'
import {
  buildPublicListing,
  publicListingMarkdown,
  simpleOpeningHours,
} from '@/lib/public-data/listing'
import type { Resource } from '@/lib/types/database'

const base = {
  id: '11111111-2222-3333-4444-555555555555',
  name: 'Benicia Food Pantry',
  slug: 'benicia-food-pantry',
  status: 'active',
  primary_category: 'food',
  categories: ['food'],
  description: 'Free groceries every week.',
  services_offered: ['Groceries', 'Hygiene kits'],
  address: '150 East K Street',
  address_type: 'physical',
  city: 'Benicia',
  state: 'CA',
  zip: '94510',
  latitude: 38.05,
  longitude: -122.15,
  phone: '(707) 555-0100',
  email: 'pantry@example.org',
  website: 'https://pantry.example.org',
  hours: { tuesday: '10:00 AM - 1:00 PM', monday: 'Closed', thursday: '10:00 AM - 1:00 PM' },
  timezone: 'America/Los_Angeles',
  last_verified_at: '2026-12-05T06:30:00Z',
  verified_date: null,
  ai_last_verified: null,
  appointment_required: false,
  eligibility_requirements: 'Benicia residents',
  required_documents: ['Photo ID if you have one'],
  fees: 'Free',
  record_restrictions: null,
  reentry_focused: true,
  languages: ['English', 'Spanish'],
  service_area: null,
} as unknown as Resource

describe('public listing data (I059)', () => {
  it('gives an agent every fact the listing page shows, with canonical links', () => {
    const listing = buildPublicListing(base)
    expect(listing).toMatchObject({
      id: base.id,
      name: 'Benicia Food Pantry',
      url: 'https://reentrymap.org/ca/benicia/benicia-food-pantry',
      shortUrl: `https://reentrymap.org/r/${base.id}`,
      primaryCategory: 'food',
      servicesOffered: ['Groceries', 'Hygiene kits'],
      location: {
        type: 'physical',
        address: '150 East K Street',
        city: 'Benicia',
        state: 'CA',
        zip: '94510',
        point: { latitude: 38.05, longitude: -122.15 },
      },
      contact: {
        phone: '(707) 555-0100',
        email: 'pantry@example.org',
        website: 'https://pantry.example.org',
      },
      hours: { confirmed: true, text: null },
      appointmentRequired: false,
      eligibility: 'Benicia residents',
      requiredDocuments: ['Photo ID if you have one'],
      builtForPeopleWithRecords: true,
      languages: ['English', 'Spanish'],
      // Dec 5 06:30 UTC is Dec 4 in the listing's Pacific timezone, as the page shows it.
      lastReviewed: '2026-12-04',
    })
    expect(Object.keys(listing.hours.byDay!)).toEqual(['monday', 'tuesday', 'thursday'])
    expect(listing.caveat).toMatch(/contact/i)
    expect(listing.source).toContain('https://reentrymap.org/methodology')
  })

  it('never gives a location for a confidential listing, even if the record has one', () => {
    const listing = buildPublicListing({
      ...base,
      address_type: 'confidential',
      address: 'Confidential location in Fremont',
      zip: '94538',
      latitude: 37.5,
      longitude: -121.9,
      formatted_address: 'Fremont, CA, USA',
    } as unknown as Resource)
    expect(listing.location.address).toBeNull()
    expect(listing.location.point).toBeNull()
    expect(listing.location.zip).toBeNull()
    expect(JSON.stringify(listing)).not.toMatch(/37\.5|121\.9/)
  })

  it('gives non-physical listings their service area and no map point', () => {
    const listing = buildPublicListing({
      ...base,
      address_type: 'hotline',
      address: '',
      latitude: 38.1,
      longitude: -122.2,
      service_area: { type: 'county', values: ['Solano County'] },
    } as unknown as Resource)
    expect(listing.location.point).toBeNull()
    expect(listing.location.address).toBeNull()
    expect(listing.location.serviceArea).toEqual({ type: 'county', values: ['Solano County'] })
    expect(listing.location.summary).toBeTruthy()
  })

  it('reads review dates the database driver returns as Date objects (found by J15)', () => {
    const listing = buildPublicListing({
      ...base,
      last_verified_at: new Date('2026-11-11T02:27:11Z'),
    } as unknown as Resource)
    // 02:27 UTC on Nov 11 is Nov 10 in Pacific time, as the page shows it.
    expect(listing.lastReviewed).toBe('2026-11-10')
    expect(listing.checkType).toBe('reviewed')
  })

  it('reports unconfirmed hours, free-text hours, unsafe websites and automated checks honestly', () => {
    const none = buildPublicListing({ ...base, hours: null } as unknown as Resource)
    expect(none.hours).toEqual({ byDay: null, text: null, confirmed: false })
    const text = buildPublicListing({ ...base, hours: '24/7' } as unknown as Resource)
    expect(text.hours).toEqual({ byDay: null, text: '24/7', confirmed: true })
    const unsafe = buildPublicListing({
      ...base,
      website: 'javascript:alert(1)',
    } as unknown as Resource)
    expect(unsafe.contact.website).toBeNull()
    const automated = buildPublicListing({
      ...base,
      ai_last_verified: '2026-12-01T00:00:00Z',
    } as unknown as Resource)
    expect(automated.lastReviewed).toBeNull()
    expect(automated.checkType).toBe('automated')
  })

  it('renders a short Markdown version with the name, link, phone and hours', () => {
    const md = publicListingMarkdown(buildPublicListing(base))
    expect(md.split('\n')[0]).toBe('# Benicia Food Pantry')
    expect(md).toContain('https://reentrymap.org/ca/benicia/benicia-food-pantry')
    expect(md).toContain('(707) 555-0100')
    expect(md).toMatch(/Tuesday: 10:00 AM - 1:00 PM/)
    expect(md.length).toBeLessThan(4000)
  })
})

describe('typed opening hours for structured data', () => {
  it('converts simple day ranges and skips closed days', () => {
    expect(simpleOpeningHours(base.hours)).toEqual([
      {
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: 'https://schema.org/Tuesday',
        opens: '10:00',
        closes: '13:00',
      },
      {
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: 'https://schema.org/Thursday',
        opens: '10:00',
        closes: '13:00',
      },
    ])
  })
  it('gives nothing rather than guessing when any day is free text', () => {
    expect(simpleOpeningHours({ monday: '9 AM - 5 PM', tuesday: 'By appointment' })).toBeNull()
    expect(simpleOpeningHours('24/7')).toBeNull()
    expect(simpleOpeningHours(null)).toBeNull()
  })
})

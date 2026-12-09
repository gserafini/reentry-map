import { describe, expect, it } from 'vitest'
import { buildListingPageSchema } from '@/lib/seo/resource-schema'
import type { Resource } from '@/lib/types/database'

const physical = {
  id: '11111111-2222-3333-4444-555555555555',
  name: 'Benicia Food Pantry',
  slug: 'benicia-food-pantry',
  primary_category: 'food',
  address: '150 East K Street',
  address_type: 'physical',
  city: 'Benicia',
  state: 'CA',
  zip: '94510',
  latitude: 38.05,
  longitude: -122.15,
  phone: '(707) 555-0100',
  hours: { tuesday: '10:00 AM - 1:00 PM', monday: 'Closed' },
  languages: ['English', 'Spanish'],
  timezone: 'America/Los_Angeles',
  last_verified_at: '2026-12-05T20:00:00Z',
} as unknown as Resource

const url = 'https://reentrymap.org/ca/benicia/benicia-food-pantry'

describe('listing page structured data for agents (I059)', () => {
  it('identifies the listing, its page, review date, languages and plain hours', () => {
    const [entity, page] = buildListingPageSchema(physical)
    expect(entity).toMatchObject({
      '@id': `${url}#listing`,
      '@type': 'LocalBusiness',
      knowsLanguage: ['English', 'Spanish'],
      openingHoursSpecification: [
        {
          '@type': 'OpeningHoursSpecification',
          dayOfWeek: 'https://schema.org/Tuesday',
          opens: '10:00',
          closes: '13:00',
        },
      ],
      geo: { latitude: 38.05, longitude: -122.15 },
    })
    expect(page).toMatchObject({
      '@type': 'WebPage',
      '@id': url,
      url,
      name: 'Benicia Food Pantry',
      lastReviewed: '2026-12-05',
      mainEntity: { '@id': `${url}#listing` },
    })
  })

  it('never gives a confidential listing an address or map point', () => {
    const [entity] = buildListingPageSchema({
      ...physical,
      address_type: 'confidential',
      address: 'Confidential location in Fremont',
    } as unknown as Resource)
    expect(entity['@type']).toBe('Service')
    expect(entity).not.toHaveProperty('address')
    expect(entity).not.toHaveProperty('geo')
    expect(JSON.stringify(entity)).not.toContain('38.05')
  })

  it('leaves out the review date for automated-check listings and free-text hours', () => {
    const [entity, page] = buildListingPageSchema({
      ...physical,
      hours: { monday: 'By appointment' },
      ai_last_verified: '2026-12-01T00:00:00Z',
    } as unknown as Resource)
    expect(entity).not.toHaveProperty('openingHoursSpecification')
    expect(page).not.toHaveProperty('lastReviewed')
  })
})

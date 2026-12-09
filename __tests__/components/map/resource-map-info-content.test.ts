import { describe, expect, it } from 'vitest'
import { buildInfoContent } from '@/components/map/ResourceMap'

const hostile = '<img src=x onerror="window.__xss=1">Shelter</script>'

describe('search map popup (B096)', () => {
  it('renders listing text as text, never as markup', () => {
    const content = buildInfoContent(
      {
        id: 'r1',
        name: hostile,
        address: `${hostile} Main St`,
        city: 'Somerset',
        state: 'KY',
        primary_category: 'housing',
        latitude: 37.09,
        longitude: -84.6,
        address_type: 'regional',
        service_area: { type: 'county', values: [`${hostile} County, KY`] },
      } as never,
      2.5,
      `${hostile} approximate`
    )
    expect(content).toBeInstanceOf(HTMLElement)
    expect(content.querySelector('img, script')).toBeNull()
    expect(content.querySelectorAll('[onerror]')).toHaveLength(0)
    expect(content.textContent).toContain(hostile)
    const links = content.querySelectorAll('a')
    expect(links.length).toBeGreaterThan(0)
    for (const link of links) expect(link.getAttribute('href')).toMatch(/^\//)
  })

  it('keeps the street address for physical listings', () => {
    const content = buildInfoContent(
      {
        id: 'r2',
        name: 'Food Pantry',
        address: '119 South Central Avenue',
        city: 'Somerset',
        state: 'KY',
        primary_category: 'food',
        latitude: 37.09,
        longitude: -84.6,
        address_type: 'physical',
      } as never,
      null,
      null
    )
    expect(content.textContent).toContain('119 South Central Avenue')
    expect(content.textContent).toContain('View Details')
  })
})

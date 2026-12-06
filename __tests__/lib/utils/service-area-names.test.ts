import { describe, it, expect } from 'vitest'
import { normalizeGeoName, parseServiceArea } from '@/lib/utils/service-area-names'

describe('normalizeGeoName', () => {
  it('lowercases, strips punctuation and collapses spaces', () => {
    expect(normalizeGeoName("  Prince George's   County ")).toBe('prince georges county')
    expect(normalizeGeoName('Miami-Dade County')).toBe('miami dade county')
    expect(normalizeGeoName('Doña Ana County')).toBe('dona ana county')
  })

  it('treats saint/st, sainte/ste, mount/mt and fort/ft as the same word', () => {
    expect(normalizeGeoName('Saint Albans')).toBe(normalizeGeoName('St. Albans'))
    expect(normalizeGeoName('Sainte Genevieve County')).toBe(
      normalizeGeoName('Ste. Genevieve County')
    )
    expect(normalizeGeoName('Mount Vernon')).toBe(normalizeGeoName('Mt. Vernon'))
    expect(normalizeGeoName('Fort Worth')).toBe(normalizeGeoName('Ft Worth'))
  })

  it('does not rewrite words that merely contain those letters', () => {
    expect(normalizeGeoName('Mountain View')).toBe('mountain view')
    expect(normalizeGeoName('Stafford')).toBe('stafford')
  })
})

describe('parseServiceArea', () => {
  it('parses a county with an explicit state', () => {
    const r = parseServiceArea({ type: 'county', values: ['Pulaski County, KY'] }, 'KY')
    expect(r.nationwide).toBe(false)
    expect(r.unparsed).toEqual([])
    expect(r.lookups).toEqual([
      {
        raw: 'Pulaski County, KY',
        kind: 'county',
        name: 'Pulaski County',
        nameKey: 'pulaski county',
        state: 'KY',
      },
    ])
  })

  it('falls back to the resource state for bare county names', () => {
    const r = parseServiceArea({ type: 'county', values: ['Henderson County'] }, 'TX')
    expect(r.lookups[0]).toMatchObject({ kind: 'county', state: 'TX', nameKey: 'henderson county' })
  })

  it('lets an explicit state override the resource state', () => {
    const r = parseServiceArea({ type: 'region', values: ['Walton County, FL'] }, 'AL')
    expect(r.lookups[0].state).toBe('FL')
  })

  it('accepts a full state name after the comma', () => {
    const r = parseServiceArea({ type: 'county', values: ['Pulaski County, Kentucky'] }, null)
    expect(r.lookups[0]).toMatchObject({ kind: 'county', state: 'KY' })
  })

  it('keeps a county with no resolvable state as unparsed rather than guessing', () => {
    const r = parseServiceArea({ type: 'county', values: ['Henderson County'] }, null)
    expect(r.lookups).toEqual([])
    expect(r.unparsed).toEqual(['Henderson County'])
  })

  it('handles hyphens, apostrophes and other county-equivalent suffixes', () => {
    const r = parseServiceArea(
      {
        type: 'counties',
        values: [
          'Miami-Dade County, FL',
          "Prince George's County, MD",
          'St. Louis city, MO',
          'Orleans Parish, LA',
          'Juneau City and Borough, AK',
          'Kusilvak Census Area, AK',
        ],
      },
      'TX'
    )
    expect(r.unparsed).toEqual([])
    expect(r.lookups.map((l) => [l.kind, l.state, l.nameKey])).toEqual([
      ['county', 'FL', 'miami dade county'],
      ['county', 'MD', 'prince georges county'],
      ['county', 'MO', 'st louis city'],
      ['county', 'LA', 'orleans parish'],
      ['county', 'AK', 'juneau city and borough'],
      ['county', 'AK', 'kusilvak census area'],
    ])
  })

  it('treats 17 bare county names as county lookups in the resource state', () => {
    const values = ['Lubbock County', 'Lamb County', 'King County']
    const r = parseServiceArea({ type: 'counties', values }, 'TX')
    expect(r.lookups).toHaveLength(3)
    expect(r.lookups.every((l) => l.kind === 'county' && l.state === 'TX')).toBe(true)
  })

  it('parses state names and abbreviations for non-city types', () => {
    const r = parseServiceArea({ type: 'region', values: ['Oregon', 'Southwest Washington'] }, 'OR')
    expect(r.lookups).toEqual([
      { raw: 'Oregon', kind: 'state', name: 'Oregon', nameKey: 'oregon', state: 'OR' },
    ])
    expect(r.unparsed).toEqual(['Southwest Washington'])
  })

  it('parses statewide from the value, or the resource state when empty', () => {
    expect(
      parseServiceArea({ type: 'statewide', values: ['Texas'] }, 'TX').lookups[0]
    ).toMatchObject({
      kind: 'state',
      state: 'TX',
    })
    expect(
      parseServiceArea({ type: 'statewide', values: ['Colorado'] }, 'TX').lookups[0].state
    ).toBe('CO')
    expect(parseServiceArea({ type: 'statewide', values: [] }, 'wa').lookups[0]).toMatchObject({
      kind: 'state',
      state: 'WA',
    })
    expect(parseServiceArea({ type: 'statewide', values: ['Statewide'] }, 'TX').unparsed).toEqual([
      'Statewide',
    ])
  })

  it('parses city values with and without a state', () => {
    const r = parseServiceArea({ type: 'city', values: ['Raleigh, NC', 'Lubbock'] }, 'TX')
    expect(r.lookups).toEqual([
      {
        raw: 'Raleigh, NC',
        kind: 'place-or-cousub',
        name: 'Raleigh',
        nameKey: 'raleigh',
        state: 'NC',
      },
      { raw: 'Lubbock', kind: 'place-or-cousub', name: 'Lubbock', nameKey: 'lubbock', state: 'TX' },
    ])
  })

  it('matches Saint Albans to the Census St. Albans key', () => {
    const r = parseServiceArea({ type: 'city', values: ['Saint Albans, VT'] }, 'VT')
    expect(r.lookups[0].nameKey).toBe(normalizeGeoName('St. Albans'))
  })

  it('does not mistake a city named like a county suffix for a county', () => {
    const r = parseServiceArea({ type: 'city', values: ['Garden City, KS'] }, 'KS')
    expect(r.lookups[0]).toMatchObject({
      kind: 'place-or-cousub',
      name: 'Garden City',
      state: 'KS',
    })
  })

  it('does not treat a city named like a state as a state', () => {
    const r = parseServiceArea({ type: 'city', values: ['Delaware, OH', 'Washington'] }, 'DC')
    expect(r.lookups.map((l) => [l.kind, l.name, l.state])).toEqual([
      ['place-or-cousub', 'Delaware', 'OH'],
      ['place-or-cousub', 'Washington', 'DC'],
    ])
  })

  it('does not treat a capitalized City suffix in a region as a county', () => {
    const r = parseServiceArea({ type: 'region', values: ['Garden City'] }, 'KS')
    expect(r.lookups).toEqual([])
    expect(r.unparsed).toEqual(['Garden City'])
  })

  it('detects nationwide from the type or the value', () => {
    expect(parseServiceArea({ type: 'nationwide', values: ['United States'] }, 'TX')).toEqual({
      lookups: [],
      nationwide: true,
      unparsed: [],
    })
    expect(parseServiceArea({ type: 'region', values: ['United States'] }, 'TX').nationwide).toBe(
      true
    )
  })

  it('reports vague regions as unparsed and tolerates empty or malformed input', () => {
    expect(
      parseServiceArea({ type: 'region', values: ['Greater Puget Sound'] }, 'WA').unparsed
    ).toEqual(['Greater Puget Sound'])
    expect(
      parseServiceArea({ type: 'region', values: ['Eastern South Dakota'] }, 'SD').lookups
    ).toEqual([])
    for (const input of [
      null,
      undefined,
      {},
      { type: 'regional', values: null },
      'x',
      { type: 'city' },
    ]) {
      expect(parseServiceArea(input as never, 'CA')).toEqual({
        lookups: [],
        nationwide: false,
        unparsed: [],
      })
    }
  })

  it('ignores blank values and removes exact duplicates', () => {
    const r = parseServiceArea(
      { type: 'county', values: ['Pima County, AZ', ' ', 'Pima County, AZ', 7 as never] },
      'AZ'
    )
    expect(r.lookups).toHaveLength(1)
    expect(r.unparsed).toEqual([])
  })
})

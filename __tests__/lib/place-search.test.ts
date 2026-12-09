// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mocks = vi.hoisted(() => ({ sql: vi.fn() }))
vi.mock('@/lib/db/client', () => ({ sql: mocks.sql }))

import {
  parsePlaceId,
  parsePlaceQuery,
  reversePlace,
  resolvePlace,
  suggestPlaces,
} from '@/lib/server/place-search'

const row = (over: Record<string, unknown> = {}) => ({
  kind: 'place',
  geoid: '2171688',
  state_abbr: 'KY',
  name: 'Somerset',
  name_lsad: 'Somerset city',
  latitude: 37.09,
  longitude: -84.6,
  ...over,
})

describe('parsePlaceQuery', () => {
  it('normalizes a plain prefix with no state filter', () => {
    expect(parsePlaceQuery('  Somer ')).toEqual({ nameKey: 'somer', states: null })
  })
  it('splits "City, ST" and "City ST"', () => {
    expect(parsePlaceQuery('Somerset, KY')).toEqual({ nameKey: 'somerset', states: ['KY'] })
    expect(parsePlaceQuery('somerset ky')).toEqual({ nameKey: 'somerset', states: ['KY'] })
  })
  it('splits county input with a state', () => {
    expect(parsePlaceQuery('pulaski county ky')).toEqual({
      nameKey: 'pulaski county',
      states: ['KY'],
    })
    expect(parsePlaceQuery('Pulaski County, Kentucky')).toEqual({
      nameKey: 'pulaski county',
      states: ['KY'],
    })
  })
  it('recognizes a trailing full state name, including multi-word ones', () => {
    expect(parsePlaceQuery('kansas city missouri')).toEqual({
      nameKey: 'kansas city',
      states: ['MO'],
    })
    expect(parsePlaceQuery('raleigh north carolina')).toEqual({
      nameKey: 'raleigh',
      states: ['NC'],
    })
  })
  it('keeps a lone state name or abbreviation as the name being searched', () => {
    expect(parsePlaceQuery('texas')).toEqual({ nameKey: 'texas', states: null })
    expect(parsePlaceQuery('new york')).toEqual({ nameKey: 'new york', states: null })
    expect(parsePlaceQuery('ky')).toEqual({ nameKey: 'ky', states: null })
  })
  it('accepts a partly typed state after a comma', () => {
    expect(parsePlaceQuery('somerset, ken')).toEqual({ nameKey: 'somerset', states: ['KY'] })
  })
  it('ignores an unknown state part', () => {
    expect(parsePlaceQuery('springfield, zzz')).toEqual({
      nameKey: 'springfield',
      states: null,
    })
  })
  it('uses the shared name key (saint -> st)', () => {
    expect(parsePlaceQuery('saint lou')?.nameKey).toBe('st lou')
  })
  it('returns null when nothing searchable remains', () => {
    expect(parsePlaceQuery('')).toBeNull()
    expect(parsePlaceQuery(' ,;. ')).toBeNull()
  })
})

describe('parsePlaceId', () => {
  it('accepts kind:geoid and rejects everything else', () => {
    expect(parsePlaceId('place:2171688')).toEqual({ kind: 'place', geoid: '2171688' })
    expect(parsePlaceId('state:21')).toEqual({ kind: 'state', geoid: '21' })
    expect(parsePlaceId('county:21199')).toEqual({ kind: 'county', geoid: '21199' })
    for (const bad of [
      '',
      'place',
      'place:',
      'zip:1234',
      'place:12ab',
      "place:1'; DROP",
      'place:1 2',
    ])
      expect(parsePlaceId(bad)).toBeNull()
  })
})

describe('suggestPlaces', () => {
  beforeEach(() => {
    mocks.sql.mockReset()
    mocks.sql.mockResolvedValue([])
  })

  it('does not query for an unsearchable string', async () => {
    expect(await suggestPlaces(' , ')).toEqual([])
    expect(mocks.sql).not.toHaveBeenCalled()
  })

  it('queries with tagged-template parameters only (no string-built SQL)', async () => {
    await suggestPlaces("somerset'; DROP TABLE x;--, ky")
    const [strings, ...values] = mocks.sql.mock.calls[0]
    expect(Array.isArray(strings) && 'raw' in strings).toBe(true)
    expect(strings.join('?')).not.toMatch(/DROP/i)
    expect(values).toContain('somerset drop table x%')
    expect(values).toContainEqual(['KY'])
  })

  it('passes the prefix and state filter', async () => {
    await suggestPlaces('somerset ky')
    const values = mocks.sql.mock.calls[0].slice(1)
    expect(values).toContain('somerset%')
    expect(values).toContainEqual(['KY'])
  })

  it('maps rows to ids, labels and points', async () => {
    mocks.sql.mockResolvedValue([
      row(),
      row({ kind: 'county', geoid: '21199', name: 'Pulaski', name_lsad: 'Pulaski County' }),
      row({ kind: 'state', geoid: '21', name: 'Kentucky', name_lsad: null }),
      row({
        kind: 'cousub',
        geoid: '3400370',
        state_abbr: 'NJ',
        name: 'Somerset',
        name_lsad: 'Somerset township',
      }),
    ])
    const places = await suggestPlaces('somer')
    expect(places).toEqual([
      {
        id: 'place:2171688',
        label: 'Somerset, KY',
        kind: 'place',
        state: 'KY',
        latitude: 37.09,
        longitude: -84.6,
      },
      {
        id: 'county:21199',
        label: 'Pulaski County, KY',
        kind: 'county',
        state: 'KY',
        latitude: 37.09,
        longitude: -84.6,
      },
      {
        id: 'state:21',
        label: 'Kentucky',
        kind: 'state',
        state: 'KY',
        latitude: 37.09,
        longitude: -84.6,
      },
      {
        id: 'cousub:3400370',
        label: 'Somerset, NJ',
        kind: 'cousub',
        state: 'NJ',
        latitude: 37.09,
        longitude: -84.6,
      },
    ])
  })

  it('drops rows whose label duplicates an earlier one and honors the limit', async () => {
    mocks.sql.mockResolvedValue([
      row({ geoid: '1' }),
      row({ geoid: '2' }),
      row({ geoid: '3', name: 'Somers' }),
      row({ geoid: '4', name: 'Somerton' }),
    ])
    const places = await suggestPlaces('somer', 2)
    expect(places.map((p) => p.label)).toEqual(['Somerset, KY', 'Somers, KY'])
  })

  it('clamps the limit', async () => {
    await suggestPlaces('somer', 9999)
    const values = mocks.sql.mock.calls[0].slice(1)
    expect(Math.max(...values.filter((v: unknown) => typeof v === 'number'))).toBeLessThanOrEqual(
      60
    )
  })
})

describe('resolvePlace', () => {
  beforeEach(() => {
    mocks.sql.mockReset()
  })
  it('rejects malformed ids without touching the database', async () => {
    expect(await resolvePlace("place:1' OR 1=1")).toBeNull()
    expect(mocks.sql).not.toHaveBeenCalled()
  })
  it('returns the place, or null when it does not exist', async () => {
    mocks.sql.mockResolvedValueOnce([row()])
    expect(await resolvePlace('place:2171688')).toMatchObject({
      id: 'place:2171688',
      label: 'Somerset, KY',
    })
    mocks.sql.mockResolvedValueOnce([])
    expect(await resolvePlace('place:9999999')).toBeNull()
  })
})

describe('reversePlace', () => {
  beforeEach(() => {
    mocks.sql.mockReset()
  })
  it('rejects out-of-range or non-finite coordinates without querying', async () => {
    for (const [lat, lng] of [
      [91, 0],
      [-91, 0],
      [0, 181],
      [0, -181],
      [NaN, 0],
      [0, Infinity],
    ])
      expect(await reversePlace(lat, lng)).toBeNull()
    expect(mocks.sql).not.toHaveBeenCalled()
  })
  it('returns the containing place, or null outside US coverage', async () => {
    mocks.sql.mockResolvedValueOnce([row()])
    expect(await reversePlace(37.09, -84.6)).toMatchObject({ label: 'Somerset, KY' })
    mocks.sql.mockResolvedValueOnce([])
    expect(await reversePlace(0, 0)).toBeNull()
  })
  it('labels a county fallback with its full name', async () => {
    mocks.sql.mockResolvedValueOnce([
      row({ kind: 'county', geoid: '21199', name: 'Pulaski', name_lsad: 'Pulaski County' }),
    ])
    expect((await reversePlace(37.1, -84.7))?.label).toBe('Pulaski County, KY')
  })
})

describe('typing a state after the comma', () => {
  it('narrows to states starting with a single typed letter', () => {
    expect(parsePlaceQuery('somerset, k')).toEqual({ nameKey: 'somerset', states: ['KS', 'KY'] })
  })

  it('ignores an unrecognizable state part instead of returning nothing', () => {
    expect(parsePlaceQuery('somerset, x')).toEqual({ nameKey: 'somerset', states: null })
  })
})

describe('ZIP codes (Census ZIP Code Tabulation Areas)', () => {
  beforeEach(() => mocks.sql.mockReset())

  it('suggests ZIP codes by prefix with their town', async () => {
    mocks.sql.mockResolvedValueOnce([
      {
        zip: '42501',
        latitude: 37.06,
        longitude: -84.63,
        place_label: 'Somerset, KY',
        state_abbr: 'KY',
      },
    ])
    const results = await suggestPlaces('4250')
    expect(results).toEqual([
      {
        id: 'zip:42501',
        label: '42501 (Somerset, KY)',
        kind: 'zip',
        state: 'KY',
        latitude: 37.06,
        longitude: -84.63,
      },
    ])
    expect(String(mocks.sql.mock.calls[0][0].join('?'))).toContain('zip_centroids')
  })

  it('resolves a ZIP id and rejects malformed ones', async () => {
    mocks.sql.mockResolvedValueOnce([
      {
        zip: '42501',
        latitude: 37.06,
        longitude: -84.63,
        place_label: 'Somerset, KY',
        state_abbr: 'KY',
      },
    ])
    expect((await resolvePlace('zip:42501'))?.label).toBe('42501 (Somerset, KY)')
    expect(await resolvePlace('zip:4250')).toBeNull()
    expect(parsePlaceId('zip:42501x')).toBeNull()
  })

  it('does not treat a two-digit number as a ZIP search', async () => {
    mocks.sql.mockResolvedValue([])
    await suggestPlaces('42')
    expect(
      mocks.sql.mock.calls.every(
        ([strings]) => !String(strings.join('?')).includes('zip_centroids')
      )
    ).toBe(true)
  })
})

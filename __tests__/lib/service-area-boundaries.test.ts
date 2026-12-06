import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/db/client', () => ({ sql: vi.fn() }))

import {
  buildServiceAreaLabel,
  deriveServiceAreaKind,
  pickBoundary,
  type BoundaryCandidate,
  type ServiceAreaBoundaryArea,
} from '@/lib/server/service-area-boundaries'
import type { ServiceAreaLookup } from '@/lib/utils/service-area-names'

const candidate = (over: Partial<BoundaryCandidate>): BoundaryCandidate => ({
  kind: 'place',
  geoid: '0',
  state_abbr: 'VT',
  name: 'X',
  name_lsad: 'X city',
  name_key: 'x',
  land_area: 1,
  ...over,
})
const cityLookup = (name: string, nameKey: string, state: string): ServiceAreaLookup => ({
  raw: name,
  kind: 'place-or-cousub',
  name,
  nameKey,
  state,
})
const area = (
  name: string,
  kind: ServiceAreaBoundaryArea['kind'],
  state: string
): ServiceAreaBoundaryArea => ({ name, kind, geoid: name, state })

describe('pickBoundary', () => {
  it('prefers an incorporated place over a county subdivision', () => {
    const picked = pickBoundary(cityLookup('Saint Albans', 'st albans', 'VT'), [
      candidate({ kind: 'cousub', geoid: 'town', name_key: 'st albans', land_area: 96_000_000 }),
      candidate({ kind: 'place', geoid: 'city', name_key: 'st albans', land_area: 5_000_000 }),
    ])
    expect(picked?.geoid).toBe('city')
  })

  it('lets a governmental town beat a same-named CDP in New England', () => {
    const picked = pickBoundary(cityLookup('Berlin', 'berlin', 'CT'), [
      candidate({
        kind: 'place',
        geoid: 'cdp',
        state_abbr: 'CT',
        name_key: 'berlin',
        name_lsad: 'Berlin CDP',
        land_area: 9,
      }),
      candidate({
        kind: 'cousub',
        geoid: 'town',
        state_abbr: 'CT',
        name_key: 'berlin',
        name_lsad: 'Berlin town',
        land_area: 68,
      }),
    ])
    expect(picked?.geoid).toBe('town')
  })

  it('falls back to a CDP when there is no town, and never uses CCDs outside governmental states', () => {
    const cdp = candidate({
      geoid: 'cdp',
      state_abbr: 'NV',
      name_key: 'pahrump',
      name_lsad: 'Pahrump CDP',
    })
    const ccd = candidate({
      kind: 'cousub',
      geoid: 'ccd',
      state_abbr: 'NV',
      name_key: 'pahrump',
      name_lsad: 'Pahrump CCD',
      land_area: 99,
    })
    expect(pickBoundary(cityLookup('Pahrump', 'pahrump', 'NV'), [ccd, cdp])?.geoid).toBe('cdp')
    expect(pickBoundary(cityLookup('Pahrump', 'pahrump', 'NV'), [ccd])).toBeNull()
  })

  it('takes the largest land area among equal matches and ignores other states', () => {
    const picked = pickBoundary(cityLookup('Berlin', 'berlin', 'OH'), [
      candidate({ geoid: 'small', state_abbr: 'OH', name_key: 'berlin', land_area: 1 }),
      candidate({ geoid: 'big', state_abbr: 'OH', name_key: 'berlin', land_area: 5 }),
      candidate({ geoid: 'other-state', state_abbr: 'GA', name_key: 'berlin', land_area: 50 }),
    ])
    expect(picked?.geoid).toBe('big')
  })

  it('matches counties and states only by their own kind', () => {
    const county: ServiceAreaLookup = {
      raw: 'x',
      kind: 'county',
      name: 'Pulaski County',
      nameKey: 'pulaski county',
      state: 'KY',
    }
    expect(
      pickBoundary(county, [
        candidate({ kind: 'county', geoid: '21199', state_abbr: 'KY', name_key: 'pulaski county' }),
        candidate({ kind: 'place', geoid: 'p', state_abbr: 'KY', name_key: 'pulaski county' }),
      ])?.geoid
    ).toBe('21199')
    const state: ServiceAreaLookup = {
      raw: 'Texas',
      kind: 'state',
      name: 'Texas',
      nameKey: 'texas',
      state: 'TX',
    }
    expect(
      pickBoundary(state, [
        candidate({ kind: 'state', geoid: '48', state_abbr: 'TX', name_key: 'texas' }),
      ])?.geoid
    ).toBe('48')
    expect(pickBoundary(state, [])).toBeNull()
  })
})

describe('buildServiceAreaLabel and deriveServiceAreaKind', () => {
  it('labels single areas', () => {
    expect(buildServiceAreaLabel([area('Pulaski County', 'county', 'KY')])).toBe(
      'Pulaski County, KY'
    )
    expect(buildServiceAreaLabel([area('Texas', 'state', 'TX')])).toBe('Texas')
    expect(buildServiceAreaLabel([area('Raleigh', 'place', 'NC')])).toBe('Raleigh, NC')
  })

  it('collapses same-state counties and towns', () => {
    expect(
      buildServiceAreaLabel([
        area('Charleston County', 'county', 'SC'),
        area('Berkeley County', 'county', 'SC'),
        area('Dorchester County', 'county', 'SC'),
      ])
    ).toBe('Charleston, Berkeley and Dorchester counties, SC')
    expect(
      buildServiceAreaLabel([area('Berlin', 'cousub', 'CT'), area('Bristol', 'cousub', 'CT')])
    ).toBe('Berlin and Bristol, CT')
  })

  it('summarizes long lists instead of listing them', () => {
    const many = Array.from({ length: 17 }, (_, i) => area(`C${i} County`, 'county', 'TX'))
    expect(buildServiceAreaLabel(many)).toBe('17 counties in Texas')
  })

  it('keeps the state on each county when states differ', () => {
    expect(
      buildServiceAreaLabel([
        area('Walton County', 'county', 'FL'),
        area('Baldwin County', 'county', 'AL'),
      ])
    ).toBe('Walton County, FL and Baldwin County, AL')
  })

  it('derives kind from what resolved', () => {
    expect(deriveServiceAreaKind([])).toBe('none')
    expect(deriveServiceAreaKind([area('A County', 'county', 'KY')])).toBe('county')
    expect(
      deriveServiceAreaKind([area('A County', 'county', 'KY'), area('B County', 'county', 'KY')])
    ).toBe('region')
    expect(deriveServiceAreaKind([area('Texas', 'state', 'TX')])).toBe('state')
    expect(deriveServiceAreaKind([area('A', 'place', 'KY'), area('B', 'cousub', 'KY')])).toBe(
      'city'
    )
    expect(
      deriveServiceAreaKind([area('Oregon', 'state', 'OR'), area('A County', 'county', 'WA')])
    ).toBe('region')
  })
})

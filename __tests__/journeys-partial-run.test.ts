import { describe, expect, it } from 'vitest'
import { isPartialRun } from '../e2e/journeys/lib/reporter'

// Only a complete staging run may write the production deploy receipt (I058).
describe('journey receipt: partial runs', () => {
  it('treats the full npm run test:journeys as complete', () => {
    expect(isPartialRun(['test', '-c', 'playwright.journeys.config.ts'])).toBe(false)
    expect(isPartialRun(['test', '--config=playwright.journeys.config.ts', '--workers', '2'])).toBe(
      false
    )
  })
  it('treats filtered runs as partial', () => {
    expect(isPartialRun(['test', '-c', 'playwright.journeys.config.ts', 'j03'])).toBe(true)
    expect(isPartialRun(['test', '-c', 'x.ts', '--project=phone'])).toBe(true)
    expect(isPartialRun(['test', '-c', 'x.ts', '-g', 'J1'])).toBe(true)
  })
})

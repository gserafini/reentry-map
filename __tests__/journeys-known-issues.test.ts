import { describe, expect, it } from 'vitest'
import { knownIssueFor, journeyTestStatus } from '../e2e/journeys/lib/reporter'

// Known, tracked defects are reported as 'known' instead of blocking deploys (I058).
describe('journey known issues', () => {
  const issues = [
    { journey: 'J14', match: '^suggestions queue shows the submitted ', item: 'B121', note: '' },
  ]
  it('matches a failing check of the same journey', () => {
    expect(
      knownIssueFor(
        { journey: 'J14', check: 'suggestions queue shows the submitted email' },
        issues
      )?.item
    ).toBe('B121')
  })
  it('never waives another journey or another check', () => {
    expect(
      knownIssueFor({ journey: 'J2', check: 'suggestions queue shows the submitted email' }, issues)
    ).toBeUndefined()
    expect(
      knownIssueFor(
        { journey: 'J14', check: 'reports queue shows the submitted listing name' },
        issues
      )
    ).toBeUndefined()
  })
  it('ships a known-issues file whose entries name a PM item', async () => {
    const file = await import('../e2e/journeys/known-issues.json')
    for (const i of file.issues) expect(i.item).toMatch(/^[BI]\d+$/)
  })
})

// A test only counts as "known" when every error it threw is one of its waived checks (J14, Dec 10:
// the report Reject step timed out, but the waived B121-B123 checks hid it and the receipt passed).
describe('journey test status', () => {
  const known = { check: 'suggestions queue shows the submitted email', status: 'known' }
  const passing = { check: 'the suggestion is now rejected', status: 'pass' }
  it('is known when every error is a waived check', () => {
    expect(
      journeyTestStatus(
        'failed',
        ['suggestions queue shows the submitted email | expected: x | actual: y'],
        [known, passing]
      )
    ).toBe('known')
  })
  it('stays failed when another error (a timeout, a thrown expectation) is among them', () => {
    expect(
      journeyTestStatus(
        'failed',
        [
          'suggestions queue shows the submitted email | expected: x | actual: y',
          'expect(locator).toHaveCount(expected) failed',
        ],
        [known, passing]
      )
    ).toBe('failed')
  })
  it('stays failed when a check failed outright, and passes others through', () => {
    expect(journeyTestStatus('failed', ['x | expected'], [{ check: 'x', status: 'fail' }])).toBe(
      'failed'
    )
    expect(journeyTestStatus('passed', [], [passing])).toBe('passed')
    expect(journeyTestStatus('timedOut', [], [known])).toBe('timedOut')
  })
})

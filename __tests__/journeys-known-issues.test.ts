import { describe, expect, it } from 'vitest'
import { knownIssueFor } from '../e2e/journeys/lib/reporter'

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

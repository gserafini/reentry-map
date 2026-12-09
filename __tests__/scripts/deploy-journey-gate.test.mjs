// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkJourneyReceipt } from '../../scripts/cli/commands/deploy.mjs'

// I058: production deploys need a passing visitor-journey run on staging for the same revision.
const SHA = 'a'.repeat(40)
function receipts(receipt) {
  const dir = mkdtempSync(join(tmpdir(), 'journey-receipts-'))
  mkdirSync(dir, { recursive: true })
  if (receipt) writeFileSync(join(dir, `${SHA}.json`), JSON.stringify(receipt))
  return dir
}
const now = Date.parse('2026-12-09T22:00:00Z')

describe('production journey gate', () => {
  it('allows a revision with a recent passing staging run', () => {
    const dir = receipts({
      revision: SHA,
      passed: true,
      failed: 0,
      finishedAt: '2026-12-09T21:00:00Z',
      baseUrl: 'http://127.0.0.1:3009',
    })
    expect(checkJourneyReceipt(SHA, { dir, now })).toMatchObject({ ok: true })
  })
  it('refuses a revision with no run, a failing run or a stale run, and says what to do', () => {
    const missing = checkJourneyReceipt(SHA, { dir: receipts(null), now })
    expect(missing.ok).toBe(false)
    expect(missing.message).toMatch(/test:journeys/)
    expect(missing.message).toMatch(/--skip-journeys/)
    const failing = checkJourneyReceipt(SHA, {
      dir: receipts({
        revision: SHA,
        passed: false,
        failed: 3,
        finishedAt: '2026-12-09T21:00:00Z',
      }),
      now,
    })
    expect(failing).toMatchObject({ ok: false })
    expect(failing.message).toMatch(/3 required checks failed/)
    const stale = checkJourneyReceipt(SHA, {
      dir: receipts({ revision: SHA, passed: true, failed: 0, finishedAt: '2026-12-07T21:00:00Z' }),
      now,
    })
    expect(stale.ok).toBe(false)
  })
  it('refuses a production deploy without an exact revision to check', () => {
    expect(checkJourneyReceipt(undefined, { dir: receipts(null), now }).ok).toBe(false)
  })
})

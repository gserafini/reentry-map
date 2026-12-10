import fs from 'node:fs'
import path from 'node:path'
import type {
  FullConfig,
  FullResult,
  Reporter,
  Suite,
  TestCase,
  TestResult,
} from '@playwright/test/reporter'
import { execFileSync } from 'node:child_process'
import { BASE_URL, IS_STAGING, OUTPUT_DIR } from './env'
import type { CheckRecord, RunMeta } from './fixtures'

interface KnownIssue {
  journey: string
  match: string
  item: string
  note: string
}
const KNOWN_ISSUES: KnownIssue[] = (() => {
  try {
    return (
      JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'known-issues.json'), 'utf8')) as {
        issues: KnownIssue[]
      }
    ).issues
  } catch {
    return []
  }
})()

/** The tracked defect a failing check belongs to, if any (e2e/journeys/known-issues.json). */
export function knownIssueFor(
  check: { journey: string; check: string },
  issues: KnownIssue[] = KNOWN_ISSUES
): KnownIssue | undefined {
  return issues.find((i) => i.journey === check.journey && new RegExp(i.match).test(check.check))
}

/** True when the run was narrowed (file filters, --project, --grep, --last-failed, --shard). */
/**
 * A failed test counts as 'known' (not blocking a deploy) only when every error it raised is one of
 * its waived checks: j.check fails softly with "<check name> | expected: ...". Any other error, such
 * as a timeout or a thrown expectation, keeps it failed (J14, Dec 10: a report that could not be
 * rejected was hidden behind the waived B121-B123 checks and the receipt passed).
 */
export function journeyTestStatus(
  status: string,
  errors: string[],
  checks: { check: string; status: string }[]
): string {
  if (status !== 'failed' || checks.some((c) => c.status === 'fail')) return status
  const known = checks.filter((c) => c.status === 'known').map((c) => `${c.check} | expected:`)
  const allKnown =
    known.length > 0 && errors.length > 0 && errors.every((e) => known.some((k) => e.includes(k)))
  return allKnown ? 'known' : status
}

export function isPartialRun(args: string[]): boolean {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a === 'test') continue
    if (a === '-c' || a === '--config' || a === '-j' || a === '--workers' || a === '--reporter') {
      i++
      continue
    }
    if (/^--(config|workers|reporter)=/.test(a)) continue
    if (/^(-g|--grep|--grep-invert|--project|--last-failed|--only-changed|--shard)(=|$)/.test(a))
      return true
    if (!a.startsWith('-')) return true
  }
  return false
}

/** Writes results.json: every check per journey and project, plus Google and console counts. */
export default class JourneyReporter implements Reporter {
  private checks: CheckRecord[] = []
  private tests: {
    journey: string
    project: string
    title: string
    status: string
    durationMs: number
  }[] = []
  private meta = {
    googleRequests: 0,
    otpSendCalls: 0,
    osmTileRequests: 0,
    consoleErrors: 0,
    pageErrors: 0,
    serverErrors: 0,
  }
  private started = Date.now()

  onBegin(_config: FullConfig, _suite: Suite) {
    this.started = Date.now()
  }

  onTestEnd(test: TestCase, result: TestResult) {
    const project = test.parent.project()?.name ?? '?'
    const testChecks: CheckRecord[] = []
    for (const a of result.attachments) {
      if (!a.body) continue
      if (a.name === 'journey-checks') {
        const checks = JSON.parse(a.body.toString()) as CheckRecord[]
        for (const c of checks) {
          const known = c.status === 'fail' ? knownIssueFor(c) : undefined
          if (known) Object.assign(c, { status: 'known', knownIssue: known.item })
        }
        testChecks.push(...checks)
        this.checks.push(...checks)
      }
      if (a.name === 'journey-meta') {
        const m = JSON.parse(a.body.toString()) as RunMeta
        this.meta.googleRequests += m.googleRequests
        this.meta.otpSendCalls += m.otpSendCalls
        this.meta.osmTileRequests += m.osmTileRequests
        this.meta.consoleErrors += m.consoleErrors.length
        this.meta.pageErrors += m.pageErrors.length
        this.meta.serverErrors += m.serverErrors.length
      }
    }
    const journey = test.title.match(/^(J\d+)/)?.[1] ?? '?'
    this.tests.push({
      journey,
      project,
      title: test.title,
      // A test that failed only through known, tracked defects does not block a deploy.
      status: journeyTestStatus(
        result.status,
        result.errors.map((e) => (e.message ?? '').replace(/\u001b\[[0-9;]*m/g, '')),
        testChecks
      ),
      durationMs: result.duration,
    })
  }

  /**
   * A complete, passing staging run writes the receipt `deploy production` requires for this
   * revision (scripts/cli/commands/deploy.mjs checkJourneyReceipt). Partial runs (a filtered
   * journey or project) never do.
   */
  private writeReceipt(out: {
    counts: { fail: number; pass: number }
    google: { requests: number }
  }) {
    const partial = isPartialRun(process.argv.slice(2))
    const allTestsPassed = this.tests.every((t) =>
      ['passed', 'skipped', 'known'].includes(t.status)
    )
    const passed =
      IS_STAGING && !partial && allTestsPassed && out.counts.fail === 0 && out.google.requests === 0
    let revision = ''
    try {
      revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
    } catch {
      return
    }
    if (!IS_STAGING || partial || !/^[a-f0-9]{40}$/.test(revision)) return
    const dir = '/home/reentrymap/journey-runs/receipts'
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(
      path.join(dir, `${revision}.json`),
      JSON.stringify(
        {
          revision,
          baseUrl: BASE_URL,
          passed,
          failed:
            out.counts.fail +
            this.tests.filter((t) => !['passed', 'skipped'].includes(t.status)).length,
          checksPassed: out.counts.pass,
          runDir: OUTPUT_DIR,
          finishedAt: new Date().toISOString(),
        },
        null,
        2
      )
    )
    console.log(`journey receipt for ${revision.slice(0, 7)}: ${passed ? 'PASSED' : 'FAILED'}`)
  }

  onEnd(result: FullResult) {
    const count = (s: string) => this.checks.filter((c) => c.status === s).length
    const out = {
      baseUrl: BASE_URL,
      startedAt: new Date(this.started).toISOString(),
      durationMs: Date.now() - this.started,
      status: result.status,
      counts: {
        pass: count('pass'),
        fail: count('fail'),
        skip: count('skip'),
        known: count('known'),
        pendingSpecFailures: this.checks.filter((c) => c.status === 'fail' && c.pendingSpec).length,
      },
      google: { requests: this.meta.googleRequests },
      otpSendCalls: this.meta.otpSendCalls,
      osmTileRequests: this.meta.osmTileRequests,
      consoleErrors: this.meta.consoleErrors,
      pageErrors: this.meta.pageErrors,
      tests: this.tests,
      checks: this.checks,
    }
    fs.mkdirSync(OUTPUT_DIR, { recursive: true })
    fs.writeFileSync(path.join(OUTPUT_DIR, 'results.json'), JSON.stringify(out, null, 2))
    this.writeReceipt(out)
    console.log(
      `\nresults.json: ${path.join(OUTPUT_DIR, 'results.json')}  (checks pass ${out.counts.pass}, fail ${out.counts.fail}, skip ${out.counts.skip}; google requests ${out.google.requests})`
    )
  }
}

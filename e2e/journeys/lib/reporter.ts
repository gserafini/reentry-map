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
import { BASE_URL, OUTPUT_DIR } from './env'
import type { CheckRecord, RunMeta } from './fixtures'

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
    for (const a of result.attachments) {
      if (!a.body) continue
      if (a.name === 'journey-checks')
        this.checks.push(...(JSON.parse(a.body.toString()) as CheckRecord[]))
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
      status: result.status,
      durationMs: result.duration,
    })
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
    console.log(
      `\nresults.json: ${path.join(OUTPUT_DIR, 'results.json')}  (checks pass ${out.counts.pass}, fail ${out.counts.fail}, skip ${out.counts.skip}; google requests ${out.google.requests})`
    )
  }
}

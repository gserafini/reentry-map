/**
 * deploy - Deployment, logs, and status.
 *
 * Subcommands:
 *   production             Deploy to production (git pull, build, restart)
 *   staging                Deploy to staging (git pull, build, restart)
 *   check-logs [--lines N] View target error logs
 *   status                 Check target status (HTTP + PM2)
 */
import { parseArgs } from 'node:util'
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { hostname, userInfo } from 'node:os'
import { error, summary, success } from '../output.mjs'
import { getTargetConfig } from '../targets.mjs'

function showHelp() {
  console.log(`
deploy - Deployment, logs, and status

Subcommands:
  production               Deploy to production
                           Runs: git pull --ff-only, npm ci, rm -rf .next/dev, npm run build, pm2 restart --update-env
  staging                  Deploy to staging
                           Runs: git pull --ff-only, npm ci, rm -rf .next/dev, npm run build, pm2 restart --update-env

  --local --revision SHA  Build an exact committed local revision (no GitHub pull)
  --skip-journeys "why"   Production only: deploy without a passing visitor-journey run
                          (live-outage repairs); the reason is logged. Normally production
                          needs a passing staging run of npm run test:journeys for the
                          same revision within 24 hours (I058).
  --dry-run               Preview deployment commands only
  refresh-staging-resources [--apply] [--dry-run]
                          Preview/copy public listings to staging; no users copied
                          --dry-run always prevents writes, even with --apply
  check-logs [--lines N]   View current PM2 runtime logs
    --lines N              Number of lines (default: 50)
    --target TARGET        production (default) or staging

  status                   Check target status (HTTP response + PM2)
    --target TARGET        production (default) or staging
`)
}

export function buildUserCommandTransport(
  target,
  userCommand,
  currentHostname = hostname(),
  currentUser = userInfo().username
) {
  const targetHost = String(target.sshHost).split('@').pop()
  const isLocalHost =
    targetHost === currentHostname || targetHost === 'localhost' || targetHost === '127.0.0.1'

  if (isLocalHost) {
    if (currentUser === target.user) {
      return {
        cmd: 'bash',
        args: ['-lc', userCommand],
      }
    }

    return {
      cmd: 'su',
      args: ['-', target.user, '-c', userCommand],
    }
  }

  return {
    cmd: 'ssh',
    args: [
      '-p',
      target.sshPort,
      target.sshHost,
      `su - ${target.user} -c ${shellQuote(userCommand)}`,
    ],
  }
}

function spawnTargetUserCommand(target, userCommand, options = {}) {
  const transport = buildUserCommandTransport(target, userCommand)
  return spawn(transport.cmd, transport.args, options)
}

function execTargetUserCommand(target, userCommand, options = {}) {
  const transport = buildUserCommandTransport(target, userCommand)
  return spawnSync(transport.cmd, transport.args, options)
}

export async function run(args) {
  const subcommand = args.find((a) => !a.startsWith('-'))

  if (!subcommand || args.includes('--help')) {
    showHelp()
    return
  }

  switch (subcommand) {
    case 'production':
      return await deployTarget('production', args)
    case 'staging':
      return await deployTarget('staging', args)
    case 'refresh-staging-resources': {
      const { refreshStagingResources } = await import('../staging-resources.mjs')
      const { values } = parseArgs({
        args,
        options: { apply: { type: 'boolean' }, 'dry-run': { type: 'boolean' } },
        allowPositionals: true,
        strict: true,
      })
      return refreshStagingResources({ dryRun: !!values['dry-run'] || !values.apply })
    }
    case 'check-logs':
      return await checkLogs(args)
    case 'status':
      return await checkStatus(args)
    default:
      error(`Unknown subcommand: ${subcommand}`)
      showHelp()
      process.exit(1)
  }
}

export function shellQuote(value) {
  return "'" + String(value).replace(/'/g, "'\\''") + "'"
}
export function buildLogCommand(target, lines = 50) {
  if (!/^\d+$/.test(String(lines)) || Number(lines) < 1 || Number(lines) > 5000)
    throw Error('Use --lines with an integer between 1 and 5000.')
  return `pm2 logs ${shellQuote(target.appName)} --lines ${Number(lines)} --nostream`
}
export function buildDeployCommand(target, { local = false, revision } = {}) {
  if (local && !/^[a-f0-9]{40}$/.test(revision || ''))
    throw Error(
      'Local deployment requires --revision with the full committed SHA from git rev-parse HEAD.'
    )
  const clean = `test -z "$(git status --porcelain)" || { echo 'Deployment refused: commit or preserve working-tree changes first.' >&2; exit 1; }`
  const sync = local
    ? `test "$(git rev-parse HEAD)" = ${shellQuote(revision)} || { echo 'Deployment refused: local HEAD differs from --revision.' >&2; exit 1; }`
    : `git pull --ff-only origin ${shellQuote(target.branch)}`
  // .next/dev holds a development server's generated route types, which tsconfig includes; a
  // stale copy names deleted routes and fails the production type check (2026-12-09).
  return `cd ${shellQuote(target.cwd)} && { ${clean}; } && { ${sync}; } && npm ci && rm -rf .next/dev && npm run build && pm2 restart ${shellQuote(target.appName)} --update-env`
}

export const JOURNEY_RECEIPTS = '/home/reentrymap/journey-runs/receipts'
const RECEIPT_MAX_AGE_MS = 24 * 60 * 60 * 1000

/**
 * I058 gate: production needs a passing visitor-journey run on staging for this exact revision.
 * Receipts are written by `npm run test:journeys` (e2e/journeys) when every required check passes.
 */
export function checkJourneyReceipt(revision, { dir = JOURNEY_RECEIPTS, now = Date.now() } = {}) {
  const how =
    'Deploy the revision to staging, run `npm run test:journeys` in ~/reentry-map-staging (as reentrymap), ' +
    'fix any failures, then deploy again. For a live-outage repair only, pass --skip-journeys "reason".'
  if (!/^[a-f0-9]{40}$/.test(revision || '')) {
    return {
      ok: false,
      message: `Production deploys need --revision SHA so the journey run can be checked. ${how}`,
    }
  }
  const file = join(dir, `${revision}.json`)
  if (!existsSync(file)) {
    return { ok: false, message: `No visitor-journey run for ${revision.slice(0, 7)}. ${how}` }
  }
  let receipt
  try {
    receipt = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return { ok: false, message: `Unreadable journey receipt ${file}. ${how}` }
  }
  if (receipt.revision !== revision || !receipt.passed) {
    return {
      ok: false,
      message: `The journey run for ${revision.slice(0, 7)} did not pass: ${receipt.failed ?? '?'} required checks failed (${receipt.runDir || file}). ${how}`,
    }
  }
  const age = now - Date.parse(receipt.finishedAt)
  if (!(age >= 0 && age <= RECEIPT_MAX_AGE_MS)) {
    return {
      ok: false,
      message: `The journey run for ${revision.slice(0, 7)} is older than 24 hours. ${how}`,
    }
  }
  return {
    ok: true,
    message: `Visitor journeys passed for ${revision.slice(0, 7)} at ${receipt.finishedAt}.`,
    receipt,
  }
}

async function deployTarget(targetName, args = []) {
  const { values } = parseArgs({
    args,
    options: {
      local: { type: 'boolean' },
      revision: { type: 'string' },
      'dry-run': { type: 'boolean' },
      'skip-journeys': { type: 'string' },
    },
    allowPositionals: true,
    strict: true,
  })
  const target = getTargetConfig(targetName)
  if (targetName === 'production' && !values['dry-run']) {
    const skip = values['skip-journeys']?.trim()
    if (skip) {
      const line = `${new Date().toISOString()} ${values.revision || 'no-revision'} skipped journeys: ${skip}\n`
      try {
        mkdirSync(JOURNEY_RECEIPTS, { recursive: true })
        appendFileSync(join(JOURNEY_RECEIPTS, 'overrides.log'), line)
      } catch {
        // Logging the override must not block an outage repair.
      }
      console.log(`Journey gate skipped: ${skip}`)
    } else {
      const gate = checkJourneyReceipt(values.revision)
      if (!gate.ok) throw new Error(gate.message)
      console.log(gate.message)
    }
  }
  const deployCmd = buildDeployCommand(target, values)
  if (values['dry-run']) {
    console.log(deployCmd)
    return
  }
  const transport = buildUserCommandTransport(target, deployCmd)

  console.log(`Deploying to ${target.name}...`)
  console.log(`SSH: ${target.sshHost}:${target.sshPort}`)
  console.log(`Command: ${transport.cmd} ${transport.args.join(' ')}\n`)

  return new Promise((resolve, reject) => {
    const child = spawnTargetUserCommand(target, deployCmd, {
      stdio: 'inherit',
    })
    child.on('close', (code) => {
      if (code === 0) {
        success(`\n${target.name} deployment complete!`)
        resolve()
      } else {
        reject(new Error(`Deployment failed with exit code ${code}`))
      }
    })
  })
}

async function checkLogs(args) {
  const { values } = parseArgs({
    args,
    options: {
      lines: { type: 'string', default: '50' },
      target: { type: 'string', default: 'production' },
    },
    allowPositionals: true,
    strict: false,
  })

  const target = getTargetConfig(values.target)
  const cmd = buildLogCommand(target, values.lines)
  return new Promise((resolve, reject) => {
    const child = spawnTargetUserCommand(target, cmd, {
      stdio: 'inherit',
    })
    child.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`SSH exited with code ${code}`))
    })
  })
}

async function checkStatus(args) {
  const { values } = parseArgs({
    args,
    options: {
      target: { type: 'string', default: 'production' },
    },
    allowPositionals: true,
    strict: false,
  })

  const target = getTargetConfig(values.target)

  // Check HTTP
  let httpStatus = 'unknown'
  try {
    const response = await fetch(target.publicUrl, { method: 'HEAD' })
    httpStatus = `${response.status} ${response.statusText}`
  } catch (err) {
    httpStatus = `ERROR: ${err.message}`
  }

  // Check PM2 via SSH
  let pm2Status = 'unknown'
  try {
    const result = execTargetUserCommand(target, `pm2 show ${target.appName} --no-color`, {
      encoding: 'utf-8',
      timeout: 15000,
    })

    if (result.status !== 0) {
      throw new Error(result.stderr || `Process exited with ${result.status}`)
    }

    pm2Status = String(result.stdout)
      .split('\n')
      .filter((l) => l.includes('status') || l.includes('uptime') || l.includes('memory'))
      .map((l) => l.trim())
      .join('\n')
  } catch {
    pm2Status = 'Could not reach server'
  }

  summary(`${target.name[0].toUpperCase()}${target.name.slice(1)} Status`, {
    URL: target.publicUrl,
    HTTP: httpStatus,
  })

  if (pm2Status) {
    console.log('PM2 Info:')
    console.log(pm2Status)
  }
}

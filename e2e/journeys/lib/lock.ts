import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/**
 * Journeys that act as the shared staging visitor account (J9, J10) run in two projects
 * (desktop and phone) at the same time. They would see each other's favorites and counts, so
 * they take turns: a directory lock that works across Playwright workers.
 */
const dir = (name: string) => path.join(os.tmpdir(), `journey-lock-${name}`)
const STALE_MS = 6 * 60_000

export async function acquire(name: string, waitMs = 5 * 60_000): Promise<void> {
  const d = dir(name)
  const until = Date.now() + waitMs
  for (;;) {
    try {
      fs.mkdirSync(d)
      return
    } catch {
      try {
        if (Date.now() - fs.statSync(d).mtimeMs > STALE_MS) fs.rmdirSync(d)
      } catch {
        /* another worker took it */
      }
      if (Date.now() > until) throw new Error(`could not take lock ${name}`)
      await new Promise((r) => setTimeout(r, 500))
    }
  }
}

export function release(name: string): void {
  try {
    fs.rmdirSync(dir(name))
  } catch {
    /* already released */
  }
}

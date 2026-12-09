import fs from 'node:fs'
import type { Page } from '@playwright/test'
import type { Journey } from './fixtures'
import { TEST_ACCOUNTS } from './env'

/**
 * Staging test-account sign-in. The password comes only from the file named by
 * JOURNEY_TEST_PASSWORD_FILE. It is never printed, logged, attached or screenshotted:
 * the field is typed after the screenshot of the form, the page navigates away on success,
 * and signing-in tests turn tracing off (a trace would record the typed value).
 */
export const NO_PASSWORD_REASON = 'no staging test password provided'

export function testPassword(): string | null {
  const file = process.env.JOURNEY_TEST_PASSWORD_FILE
  if (!file) return null
  try {
    const value = fs.readFileSync(file, 'utf8').replace(/\r?\n$/, '')
    return value.length > 0 ? value : null
  } catch {
    return null
  }
}

export const hasPassword = (): boolean => testPassword() !== null

export interface SignInResult {
  ok: boolean
  /** The visible error text when sign-in failed (never the password). */
  error?: string
  /** The site allows 10 password sign-ins per account per 15 minutes; a 429 is not a test failure. */
  rateLimited?: boolean
}
export const RATE_LIMIT_REASON =
  'sign-in rate limit (429): the site allows 10 password sign-ins per account per 15 minutes; rerun later'

/**
 * Opens /auth/login (optionally with ?redirect=), signs in by email and password,
 * and waits for the page to leave the sign-in screen. Returns without asserting where it went.
 */
export async function signIn(
  page: Page,
  j: Journey,
  who: keyof typeof TEST_ACCOUNTS,
  redirect?: string,
  opts: { stay?: boolean } = {}
): Promise<SignInResult> {
  const password = testPassword()
  if (!password) throw new Error(NO_PASSWORD_REASON)
  // stay: the sign-in dialog is already open (the visitor was sent here), so do not navigate.
  if (!opts.stay)
    await page.goto(`/auth/login${redirect ? `?redirect=${encodeURIComponent(redirect)}` : ''}`)
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Email').waitFor({ state: 'visible', timeout: 15_000 })
  await j.shot(page, `sign-in-form-${who}`) // before the password is typed
  await dialog.getByLabel('Email').fill(TEST_ACCOUNTS[who])
  await dialog.getByPlaceholder('Enter your password').fill(password)
  let status = 0
  const onResponse = (r: { url(): string; status(): number }) => {
    if (r.url().includes('/api/auth/callback/credentials')) status = r.status()
  }
  page.on('response', onResponse)
  await dialog.getByRole('button', { name: 'Login' }).click()
  const left = await page
    .waitForURL((u) => !u.pathname.startsWith('/auth/login'), { timeout: 20_000 })
    .then(() => true)
    .catch(() => false)
  page.off('response', onResponse)
  if (left) return { ok: true }
  if (status === 429) {
    j.allowConsole(/429/)
    return { ok: false, rateLimited: true, error: RATE_LIMIT_REASON }
  }
  const error = await page
    .getByRole('alert')
    .first()
    .innerText()
    .catch(() => 'still on the sign-in page')
  return { ok: false, error: error.slice(0, 200) }
}

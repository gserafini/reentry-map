// @vitest-environment node
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { checkPassword, PASSWORD_MIN_LENGTH } from '@/lib/auth/password-policy'

function pwnedResponse(password: string, count = 42) {
  const sha1 = createHash('sha1').update(password).digest('hex').toUpperCase()
  return new Response(`0000000000000000000000000000000000A:1\r\n${sha1.slice(5)}:${count}\r\n`)
}

describe('password policy (B104)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('requires at least 12 characters', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(''))
    )
    expect(PASSWORD_MIN_LENGTH).toBe(12)
    expect(await checkPassword('short-pass1')).toMatch(/at least 12 characters/)
    expect(await checkPassword('a-much-longer-passphrase')).toBeNull()
  })

  it('rejects passwords longer than bcrypt can use (72 bytes)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(''))
    )
    expect(await checkPassword('é'.repeat(37))).toMatch(/too long/) // 74 bytes
    expect(await checkPassword('a'.repeat(72))).toBeNull()
  })

  it('rejects passwords found in known breaches, sending only a hash prefix', async () => {
    const fetcher = vi.fn(async () => pwnedResponse('correct horse battery'))
    vi.stubGlobal('fetch', fetcher)
    expect(await checkPassword('correct horse battery')).toMatch(/data breach/)
    const [url] = fetcher.mock.calls[0] as unknown as [string]
    expect(url).toMatch(/^https:\/\/api\.pwnedpasswords\.com\/range\/[0-9A-F]{5}$/)
    expect(url).not.toContain('correct')
  })

  it('allows the password when the breach service is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    expect(await checkPassword('a-much-longer-passphrase')).toBeNull()
  })
})

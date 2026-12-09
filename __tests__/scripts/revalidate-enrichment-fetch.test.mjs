import { describe, expect, it, vi } from 'vitest'

describe('revalidate-enrichment fetch guard', () => {
  it('uses the public-URL guard and rejects loopback/private targets without a network call', async () => {
    const realFetch = vi.fn(() => {
      throw new Error('bare fetch must not be used')
    })
    vi.stubGlobal('fetch', realFetch)
    const { fetchText } = await import('../../scripts/revalidate-enrichment.mjs')
    for (const url of [
      'http://127.0.0.1/',
      'http://localhost/',
      'http://169.254.169.254/latest/meta-data/',
      'http://10.0.0.5/admin',
      'http://[::1]/',
    ]) {
      expect(await fetchText(url)).toBe('')
    }
    expect(realFetch).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})

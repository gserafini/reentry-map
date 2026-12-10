// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({ send: vi.fn(async () => undefined) }))
vi.mock('@/lib/server/usage-counts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/server/usage-counts')>()),
  sendUsage: mocks.send,
  usageConfig: () => ({
    url: 'http://127.0.0.1:3271/stats/api/send',
    websiteId: 'site-1',
    key: 'k',
    skip: ['127.0.0.1'],
  }),
}))

import { POST } from '@/app/api/usage/route'

function tap(body: unknown, headers: Record<string, string> = {}) {
  return new NextRequest('https://reentrymap.org/api/usage', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-forwarded-for': '203.0.113.9',
      referer: 'https://reentrymap.org/ca/benicia/benicia-food-pantry',
      'user-agent': 'Mozilla/5.0',
      ...headers,
    },
    body: JSON.stringify(body),
  })
}

describe('POST /api/usage (named taps, F039)', () => {
  beforeEach(() => mocks.send.mockClear())

  it('counts an agreed tap against the route of the page it came from', async () => {
    const res = await POST(tap({ name: 'call' }))
    expect(res.status).toBe(204)
    // Umami's reply carries a cache token that also works as a share token (GHSA-3xx8-742v-m4mq):
    // the browser must get an empty answer, never Umami's.
    expect(await res.text()).toBe('')
    expect(mocks.send).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ name: 'call', route: '/ca/[city]/[listing]', ip: '203.0.113.9' })
    )
  })

  it('refuses anything that is not an agreed tap, and never forwards extra fields', async () => {
    expect((await POST(tap({ name: 'typed words here' }))).status).toBe(400)
    await POST(tap({ name: 'call', words: 'secret', data: { q: 'x' } }))
    const hit = (mocks.send.mock.calls.at(-1) as unknown as [unknown, Record<string, unknown>])[1]
    expect(JSON.stringify(hit)).not.toMatch(/secret|"q"/)
  })

  it('answers 204 but counts nothing for Do Not Track, GPC or our own server', async () => {
    await POST(tap({ name: 'call' }, { dnt: '1' }))
    await POST(tap({ name: 'call' }, { 'sec-gpc': '1' }))
    await POST(tap({ name: 'call' }, { 'x-forwarded-for': '127.0.0.1' }))
    expect(mocks.send).not.toHaveBeenCalled()
  })

  it('counts a page view the browser reports, as its route pattern and the referring site only', async () => {
    const res = await POST(
      tap({ page: '/ca/benicia?x=1', referrer: 'https://www.google.com/search?q=reentry+help' })
    )
    expect(res.status).toBe(204)
    expect(await res.text()).toBe('')
    expect(mocks.send).toHaveBeenCalledTimes(1)
    const hit = (mocks.send.mock.calls[0] as unknown as [unknown, Record<string, unknown>])[1]
    expect(hit).toMatchObject({ route: '/ca/[city]', referrer: 'https://www.google.com' })
    expect(hit.name).toBeUndefined()
    expect(JSON.stringify(hit)).not.toMatch(/benicia|reentry\+help|x=1/)
  })

  it('adds a category-only search count when a results page is viewed', async () => {
    await POST(tap({ page: '/resources?categories=food&lat=38&lng=-122&search=bed+tonight' }))
    expect(mocks.send).toHaveBeenCalledTimes(2)
    expect(mocks.send).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        route: '/resources',
        name: 'search',
        data: { category: 'food', place: 'nearby' },
      })
    )
    expect(JSON.stringify(mocks.send.mock.calls)).not.toMatch(/bed|tonight|38|-122/)
  })

  it('counts no page view for staff pages, other sites, or our own server', async () => {
    expect((await POST(tap({ page: '/admin/resources' }))).status).toBe(204)
    expect(
      (await POST(tap({ page: '/ca/benicia' }, { 'x-forwarded-for': '127.0.0.1' }))).status
    ).toBe(204)
    expect((await POST(tap({ page: '/ca/benicia' }, { dnt: '1' }))).status).toBe(204)
    expect(mocks.send).not.toHaveBeenCalled()
    expect((await POST(tap({ page: 'https://example.com/ca/benicia' }))).status).toBe(400)
    expect((await POST(tap({ page: '//example.com/ca/benicia' }))).status).toBe(400)
    expect((await POST(tap({ page: '/' + 'a'.repeat(3000) }))).status).toBe(400)
    expect((await POST(tap({}))).status).toBe(400)
    expect(mocks.send).not.toHaveBeenCalled()
  })
})

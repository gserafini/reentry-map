// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ sql: vi.fn() }))
vi.mock('@/lib/utils/admin-auth', () => ({
  checkAdminAuth: vi.fn().mockResolvedValue({ isAuthorized: false }),
}))
vi.mock('@/lib/db/client', () => ({ sql: mocks.sql }))
vi.mock('@/lib/api/settings', () => ({
  getAISystemStatus: vi.fn().mockResolvedValue({ isVerificationActive: false }),
}))
vi.mock('@/lib/ai-agents/verification-agent', () => ({ VerificationAgent: vi.fn() }))

import { POST } from '@/app/api/resources/suggest-batch/route'

const item = (name: string, website?: unknown) => ({
  name,
  city: 'Lubbock',
  state: 'TX',
  primary_category: 'general-support',
  address_type: 'regional',
  service_area: { type: 'statewide', values: ['Texas'] },
  website,
})

const post = (resources: unknown[]) =>
  POST(
    new Request('https://reentrymap.org/api/resources/suggest-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ resources }),
    }) as never
  )

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  // duplicate lookups return nothing, inserts return a row
  mocks.sql.mockImplementation(async (strings: TemplateStringsArray) =>
    strings.join('').includes('INSERT INTO resource_suggestions') ? [{ id: 's1' }] : []
  )
})

const insertedWebsites = () =>
  mocks.sql.mock.calls
    .filter(([s]) =>
      (s as TemplateStringsArray).join('').includes('INSERT INTO resource_suggestions')
    )
    .map(([, ...values]) => values)

describe('suggest-batch website validation', () => {
  it.each(['javascript:alert(1)', 'data:text/html,x', 'not a url', 'ftp://example.org'])(
    'errors only the item with website %j and does not insert it',
    async (bad) => {
      const res = await post([item('Bad One', bad), item('Good One', 'https://example.org/')])
      const body = (await res.json()) as {
        stats: { submitted: number; errors: number }
        error_details: string[]
      }
      expect(body.stats.errors).toBe(1)
      expect(body.stats.submitted).toBe(1)
      expect(body.error_details.join(' ')).toMatch(/Bad One.*website/i)
      const inserts = insertedWebsites()
      expect(inserts).toHaveLength(1)
      expect(inserts[0]).toContain('https://example.org/')
      expect(inserts[0]).not.toContain(bad)
    }
  )

  it('still accepts items with no website', async () => {
    const res = await post([item('No Site')])
    const body = (await res.json()) as { stats: { submitted: number; errors: number } }
    expect(body.stats.submitted).toBe(1)
    expect(body.stats.errors).toBe(0)
  })
})

// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({ sql: vi.fn(), session: vi.fn() }))
vi.mock('@/lib/db/client', () => ({ sql: mocks.sql }))
vi.mock('next-auth', () => ({ getServerSession: mocks.session }))
vi.mock('@/lib/auth/config', () => ({ authOptions: {} }))

import { getResourceReviews } from '@/lib/api/reviews'
import { GET } from '@/app/api/reviews/route'

const RESOURCE = '33333333-3333-4333-8333-333333333333'
const VIEWER = '44444444-4444-4444-8444-444444444444'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.sql.mockResolvedValue([])
  mocks.session.mockResolvedValue(null)
})

describe('getResourceReviews public projection', () => {
  it('does not select the reviewer user id in either position', async () => {
    await getResourceReviews(RESOURCE)
    const text = (mocks.sql.mock.calls[0][0] as TemplateStringsArray).join('?')
    const projection = text.slice(0, text.indexOf('FROM resource_reviews'))
    expect(projection).not.toMatch(/rr\.user_id\s*,/)
    expect(projection).not.toMatch(/u\.id/)
    expect(projection).toContain('is_own_review')
    expect(projection).toContain("'name', u.name")
  })

  it('binds the viewer id (or null) for the own-review comparison', async () => {
    await getResourceReviews(RESOURCE, VIEWER)
    expect(mocks.sql.mock.calls[0].slice(1)).toContain(VIEWER)
    await getResourceReviews(RESOURCE)
    expect(mocks.sql.mock.calls[1].slice(1)).toContain(null)
  })
})

describe('GET /api/reviews', () => {
  it('passes the session user id to the query so own-review is computed server-side', async () => {
    mocks.session.mockResolvedValue({ user: { id: VIEWER } })
    const spy = vi.fn()
    mocks.sql.mockImplementation(async (...args: unknown[]) => {
      spy(...args)
      return [{ id: 'r1', is_own_review: true, user: { name: 'N', avatar_url: null } }]
    })
    const res = await GET(
      new NextRequest(`https://example.test/api/reviews?resourceId=${RESOURCE}`)
    )
    const body = (await res.json()) as { data: Array<Record<string, unknown>> }
    expect(spy.mock.calls[0].slice(1)).toContain(VIEWER)
    expect(body.data[0].is_own_review).toBe(true)
    expect(JSON.stringify(body)).not.toContain(VIEWER)
  })
})

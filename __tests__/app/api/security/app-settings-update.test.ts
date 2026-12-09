// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({ auth: vi.fn(), sql: vi.fn() }))
vi.mock('@/lib/utils/admin-auth', () => ({ checkAdminAuth: mocks.auth }))
vi.mock('@/lib/db/client', () => {
  const sql = Object.assign(mocks.sql, {})
  return { sql }
})

import { POST } from '@/app/api/settings/update/route'
import { updateAppSettings } from '@/lib/api/settings'

const post = (body: unknown) =>
  new NextRequest('https://example.test/api/settings/update', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.auth.mockResolvedValue({ isAuthorized: true, authMethod: 'session', userId: 'u' })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('settings update route', () => {
  it.each([
    ['id', { id: '00000000-0000-4000-8000-000000000000' }],
    ['sms_provider_configured', { sms_provider_configured: true }],
    ['created_at', { created_at: 'x' }],
    ['a mix of valid and unknown keys', { ai_master_enabled: true, evil_column: true }],
    ['non-boolean values', { ai_master_enabled: 'yes' }],
    ['an empty body', {}],
  ])('rejects %s with 400 before touching the database', async (_l, body) => {
    const res = await POST(post(body))
    expect(res.status).toBe(400)
    expect(mocks.sql).not.toHaveBeenCalled()
  })

  it('accepts the boolean toggles the admin UI sends', async () => {
    mocks.sql.mockResolvedValueOnce([{ id: 'row' }]).mockResolvedValueOnce([])
    const res = await POST(post({ ai_master_enabled: true }))
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true })
  })

  it('returns a generic 500 and never the database error text', async () => {
    mocks.sql.mockRejectedValue(new Error('relation "app_settings" SECRET_DB_DETAIL'))
    const res = await POST(post({ ai_master_enabled: true }))
    expect(res.status).toBe(500)
    expect(JSON.stringify(await res.json())).not.toContain('SECRET_DB_DETAIL')
  })
})

describe('updateAppSettings', () => {
  it('does not leak raw error text', async () => {
    mocks.sql.mockRejectedValue(new Error('SECRET_DB_DETAIL'))
    const result = await updateAppSettings({ ai_master_enabled: true })
    expect(result.success).toBe(false)
    expect(result.error).not.toContain('SECRET_DB_DETAIL')
  })
})

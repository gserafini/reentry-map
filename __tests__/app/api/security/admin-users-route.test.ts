// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const ADMIN_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_ID = '22222222-2222-4222-8222-222222222222'

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  selectResults: [] as unknown[],
  set: vi.fn(),
  deleteWhere: vi.fn(),
}))

vi.mock('@/lib/utils/admin-auth', () => ({ checkAdminAuth: mocks.auth }))
vi.mock('@/lib/db/client', () => {
  // Thenable chain: every builder method returns the chain; awaiting yields the next queued result.
  const chain = (): Record<string, unknown> => {
    const c: Record<string, unknown> = {}
    for (const m of ['from', 'where', 'orderBy', 'limit']) c[m] = () => c
    c.then = (resolve: (v: unknown) => void) => resolve(mocks.selectResults.shift() ?? [])
    return c
  }
  return {
    db: {
      select: () => chain(),
      update: () => ({
        set: (values: unknown) => {
          mocks.set(values)
          return {
            where: () => ({
              returning: async () => [
                { id: OTHER_ID, email: 'a@example.test', isAdmin: false, name: 'N' },
              ],
            }),
          }
        },
      }),
      delete: () => ({ where: async (...a: unknown[]) => mocks.deleteWhere(...a) }),
    },
  }
})

import { PATCH, DELETE } from '@/app/api/admin/users/route'

const req = (method: string, body: unknown) =>
  new NextRequest('https://example.test/api/admin/users', {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.selectResults.length = 0
  mocks.auth.mockResolvedValue({ isAuthorized: true, authMethod: 'session', userId: ADMIN_ID })
  vi.spyOn(console, 'info').mockImplementation(() => {})
})

describe('admin users PATCH allowlist', () => {
  it.each([
    ['password_hash', { password_hash: 'x' }],
    ['passwordHash', { passwordHash: 'x' }],
    ['email', { email: 'attacker@example.test' }],
    ['id', { id: ADMIN_ID }],
    ['an unknown column', { updated_at: 'now' }],
  ])('rejects %s with 400 and never writes', async (_label, updates) => {
    const res = await PATCH(req('PATCH', { userId: OTHER_ID, updates }))
    expect(res.status).toBe(400)
    expect(mocks.set).not.toHaveBeenCalled()
  })

  it('writes only the allowlisted fields the admin UI sends, mapped to real columns', async () => {
    mocks.selectResults.push([{ id: OTHER_ID, isAdmin: false }])
    const res = await PATCH(
      req('PATCH', {
        userId: OTHER_ID,
        updates: { first_name: 'Ada', last_name: 'Lovelace', phone: '5551234567', is_admin: false },
      })
    )
    expect(res.status).toBe(200)
    const written = mocks.set.mock.calls[0][0] as Record<string, unknown>
    expect(Object.keys(written).sort()).toEqual(['isAdmin', 'name', 'phone', 'updatedAt'])
    expect(written.name).toBe('Ada Lovelace')
  })

  it('saves the single name field the admin users page edits', async () => {
    mocks.selectResults.push([{ id: OTHER_ID, isAdmin: false }])
    const res = await PATCH(
      req('PATCH', { userId: OTHER_ID, updates: { name: 'Ada Lovelace', phone: '' } })
    )
    expect(res.status).toBe(200)
    const written = mocks.set.mock.calls[0][0] as Record<string, unknown>
    expect(written.name).toBe('Ada Lovelace')
    expect(written.phone).toBeNull()
  })

  it('refuses to demote yourself with 409', async () => {
    mocks.selectResults.push([{ id: ADMIN_ID, isAdmin: true }])
    const res = await PATCH(req('PATCH', { userId: ADMIN_ID, updates: { is_admin: false } }))
    expect(res.status).toBe(409)
    expect(mocks.set).not.toHaveBeenCalled()
  })

  it('refuses to remove the last admin with 409', async () => {
    mocks.selectResults.push([{ id: OTHER_ID, isAdmin: true }], [{ n: 1 }])
    const res = await PATCH(req('PATCH', { userId: OTHER_ID, updates: { is_admin: false } }))
    expect(res.status).toBe(409)
    expect(((await res.json()) as { error: string }).error).toMatch(/last admin/i)
    expect(mocks.set).not.toHaveBeenCalled()
  })

  it('logs a structured audit line on success', async () => {
    mocks.selectResults.push([{ id: OTHER_ID, isAdmin: true }], [{ n: 2 }])
    const res = await PATCH(req('PATCH', { userId: OTHER_ID, updates: { is_admin: false } }))
    expect(res.status).toBe(200)
    const line = (console.info as unknown as ReturnType<typeof vi.fn>).mock.calls
      .map((c) => String(c[0]))
      .find((l) => l.includes('admin_user_update'))
    expect(line).toBeDefined()
    expect(line).toContain(OTHER_ID)
    expect(line).toContain(ADMIN_ID)
  })
})

describe('admin users DELETE guards', () => {
  it('refuses to delete yourself with 409', async () => {
    const res = await DELETE(req('DELETE', { userId: ADMIN_ID }))
    expect(res.status).toBe(409)
    expect(mocks.deleteWhere).not.toHaveBeenCalled()
  })

  it('refuses to delete the last admin with 409', async () => {
    mocks.selectResults.push([{ id: OTHER_ID, isAdmin: true }], [{ n: 1 }])
    const res = await DELETE(req('DELETE', { userId: OTHER_ID }))
    expect(res.status).toBe(409)
    expect(mocks.deleteWhere).not.toHaveBeenCalled()
  })

  it('deletes a non-admin user', async () => {
    mocks.selectResults.push([{ id: OTHER_ID, isAdmin: false }])
    const res = await DELETE(req('DELETE', { userId: OTHER_ID }))
    expect(res.status).toBe(200)
    expect(mocks.deleteWhere).toHaveBeenCalledTimes(1)
  })
})

// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it, vi, beforeEach } from 'vitest'

const db = vi.hoisted(() => ({ calls: [] as { query: string; values: unknown[] }[], fail: false }))
vi.mock('@/lib/db/client', () => ({
  sql: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    db.calls.push({ query: strings.join('?'), values })
    if (db.fail)
      throw new Error('column "admin_notes" of relation "resource_updates" does not exist')
    return [{ id: 'u1', status: 'rejected' }]
  }),
}))

import { updateUpdateStatus } from '@/lib/api/updates'
import { resourceUpdates } from '@/lib/db/schema'

describe('reviewing a listing report (J14: reject did nothing)', () => {
  beforeEach(() => {
    db.calls = []
    db.fail = false
  })

  it('records the status, the admin notes and which admin reviewed it', async () => {
    const result = await updateUpdateStatus('u1', 'rejected', 'Duplicate report', 'admin-1')
    expect(result.error).toBeNull()
    const { query, values } = db.calls[0]
    expect(query).toMatch(/admin_notes\s*=/)
    expect(query).toMatch(/reviewed_by\s*=/)
    expect(values).toEqual(
      expect.arrayContaining(['rejected', 'Duplicate report', 'admin-1', 'u1'])
    )
  })

  it('the admin_notes column it writes exists: a migration adds it and the schema declares it', () => {
    const dir = 'lib/db/migrations'
    const adds = readdirSync(dir).some((f) =>
      /ALTER TABLE\s+resource_updates[\s\S]*ADD COLUMN IF NOT EXISTS admin_notes/i.test(
        readFileSync(`${dir}/${f}`, 'utf8')
      )
    )
    expect(adds).toBe(true)
    expect(Object.keys(resourceUpdates)).toContain('adminNotes')
  })

  it('returns a readable error the browser can show, not an empty object', async () => {
    db.fail = true
    const result = await updateUpdateStatus('u1', 'applied')
    expect(JSON.parse(JSON.stringify(result)).error).toBe('Could not update the report status')
  })
})

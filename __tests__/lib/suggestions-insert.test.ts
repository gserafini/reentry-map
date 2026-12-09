// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

// B114 follow-up: hours must reach the jsonb column once-encoded. Pre-stringifying them
// and letting the driver encode again stored "\"Tue 10-1\"" instead of "Tue 10-1".
const mocks = vi.hoisted(() => {
  const inserted: Record<string, unknown>[] = []
  const sql = Object.assign(
    (first: unknown, ...rest: unknown[]) => {
      if (Array.isArray(first) && 'raw' in (first as object)) {
        return Promise.resolve([{ id: 's1', ...(inserted.at(-1) || {}) }])
      }
      inserted.push(first as Record<string, unknown>)
      return { helper: first, rest }
    },
    { json: (value: unknown) => ({ jsonValue: value }) }
  )
  return { sql, inserted }
})
vi.mock('@/lib/db/client', () => ({ sql: mocks.sql }))

import { submitSuggestion } from '@/lib/api/suggestions'

describe('submitSuggestion hours encoding', () => {
  it('passes text hours to the driver as JSON, not as a pre-encoded string', async () => {
    const result = await submitSuggestion({ name: 'X', hours: 'Tue and Thu 10 AM - 1 PM' })
    expect(result.error).toBeNull()
    expect(mocks.inserted.at(-1)!.hours).toEqual({ jsonValue: 'Tue and Thu 10 AM - 1 PM' })
  })
  it('passes hours by day as JSON too', async () => {
    await submitSuggestion({ name: 'X', hours: { monday: '9-5' } })
    expect(mocks.inserted.at(-1)!.hours).toEqual({ jsonValue: { monday: '9-5' } })
  })
})

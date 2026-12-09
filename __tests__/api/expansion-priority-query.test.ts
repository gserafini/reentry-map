import { describe, expect, it } from 'vitest'
import { parseExpansionPriorityPaging } from '@/lib/api/expansion-priority-query'

const parse = (query: string) => parseExpansionPriorityPaging(new URLSearchParams(query))

describe('expansion priority sorting and paging (B098)', () => {
  it('only orders by allowlisted columns', () => {
    expect(parse('sort_field=city&sort_direction=asc').orderClause).toBe('ORDER BY city ASC')
    for (const hostile of [
      '(SELECT pg_sleep(5))',
      'priority_score; DROP TABLE resources',
      'CASE WHEN (1=1) THEN city ELSE state END',
      'priority_score--',
      '',
    ]) {
      expect(parse(`sort_field=${encodeURIComponent(hostile)}`).orderClause).toBe(
        'ORDER BY priority_score DESC'
      )
    }
  })

  it('treats any direction other than asc as descending', () => {
    expect(parse('sort_direction=asc;DELETE').orderClause).toBe('ORDER BY priority_score DESC')
  })

  it('clamps limit and offset to safe integers', () => {
    expect(parse('limit=abc&offset=-5')).toMatchObject({ limit: 50, offset: 0 })
    expect(parse('limit=100000&offset=12.7')).toMatchObject({ limit: 200, offset: 12 })
    expect(parse('limit=0').limit).toBe(1)
    expect(parse('limit=25&offset=50').limitClause).toBe('LIMIT 25 OFFSET 50')
  })

  it('ignores a non-numeric minimum priority score', () => {
    expect(parse('min_priority_score=1%20OR%201%3D1').minPriorityScore).toBeUndefined()
    expect(parse('min_priority_score=40').minPriorityScore).toBe(40)
  })
})

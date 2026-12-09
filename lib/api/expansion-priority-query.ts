import type { ExpansionPrioritySortOptions } from '@/lib/types/expansion'

// Columns that may appear in ORDER BY. Anything else falls back to priority_score (B098).
const SORT_FIELDS: readonly ExpansionPrioritySortOptions['field'][] = [
  'priority_score',
  'created_at',
  'target_launch_date',
  'city',
  'state',
  'progress_percentage',
]
const DEFAULT_LIMIT = 50
const MAX_LIMIT = 200

function toInteger(value: string | null): number | undefined {
  if (value === null || value.trim() === '') return undefined
  const number = Number(value)
  return Number.isFinite(number) ? Math.trunc(number) : undefined
}

/** Sorting, paging and numeric filters for the expansion priority list, safe for raw SQL. */
export function parseExpansionPriorityPaging(searchParams: URLSearchParams) {
  const requestedField = searchParams.get('sort_field') as ExpansionPrioritySortOptions['field']
  const sortField = SORT_FIELDS.includes(requestedField) ? requestedField : 'priority_score'
  const sortDirection: 'asc' | 'desc' =
    searchParams.get('sort_direction') === 'asc' ? 'asc' : 'desc'
  const limit = Math.min(
    MAX_LIMIT,
    Math.max(1, toInteger(searchParams.get('limit')) ?? DEFAULT_LIMIT)
  )
  const offset = Math.max(0, toInteger(searchParams.get('offset')) ?? 0)
  return {
    sortField,
    sortDirection,
    limit,
    offset,
    minPriorityScore: toInteger(searchParams.get('min_priority_score')),
    orderClause: `ORDER BY ${sortField} ${sortDirection === 'asc' ? 'ASC' : 'DESC'}`,
    limitClause: `LIMIT ${limit} OFFSET ${offset}`,
  }
}

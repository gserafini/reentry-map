import { describe, expect, it } from 'vitest'
import { safeHttpUrl } from '@/lib/utils/safe-url'

describe('safeHttpUrl', () => {
  it('returns http and https URLs trimmed', () => {
    expect(safeHttpUrl(' https://example.org/a?b=1 ')).toBe('https://example.org/a?b=1')
    expect(safeHttpUrl('http://example.org')).toBe('http://example.org')
  })

  it.each([
    'javascript:alert(1)',
    'JAVASCRIPT:alert(1)',
    'data:text/html,<script>1</script>',
    'ftp://example.org',
    'file:///etc/passwd',
    '//example.org',
    'example.org',
    'https://',
    '',
    '   ',
  ])('rejects %j', (value) => {
    expect(safeHttpUrl(value)).toBeNull()
  })

  it('rejects non-strings and overlong values', () => {
    expect(safeHttpUrl(null)).toBeNull()
    expect(safeHttpUrl(undefined)).toBeNull()
    expect(safeHttpUrl(42)).toBeNull()
    expect(safeHttpUrl('https://example.org/' + 'a'.repeat(2100))).toBeNull()
  })
})

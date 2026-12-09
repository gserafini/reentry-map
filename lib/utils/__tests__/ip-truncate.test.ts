import { describe, expect, it } from 'vitest'
import { truncateIpForLookup } from '../ip-truncate'

describe('truncateIpForLookup', () => {
  it('truncates IPv4 to /24', () => {
    expect(truncateIpForLookup('203.0.113.77')).toBe('203.0.113.0')
    expect(truncateIpForLookup(' 8.8.4.4 ')).toBe('8.8.4.0')
  })

  it('truncates IPv6 to /48 including compressed forms', () => {
    expect(truncateIpForLookup('2001:db8:abcd:1234:5678:9abc:def0:1234')).toBe('2001:db8:abcd::')
    expect(truncateIpForLookup('2001:db8::1')).toBe('2001:db8:0::')
    expect(truncateIpForLookup('2001:DB8:AB::ff')).toBe('2001:db8:ab::')
    expect(truncateIpForLookup('::2')).toBe('0:0:0::')
  })

  it('truncates IPv4-mapped IPv6 as IPv4', () => {
    expect(truncateIpForLookup('::ffff:203.0.113.77')).toBe('203.0.113.0')
    expect(truncateIpForLookup('::ffff:cb00:714d')).toBe('203.0.113.0')
  })

  it('returns null for invalid input', () => {
    for (const bad of [
      '',
      'unknown',
      'localhost',
      '999.1.1.1',
      '1.2.3',
      '127.1',
      'fe80::1%eth0',
      'abc:::1',
      null,
      undefined,
    ]) {
      expect(truncateIpForLookup(bad as string)).toBeNull()
    }
  })
})

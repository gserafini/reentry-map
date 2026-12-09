import { isIP } from 'node:net'
import ipaddr from 'ipaddr.js'

/**
 * Reduce a client address to a coarse network prefix before it leaves the server.
 * IPv4 keeps /24 (last octet 0); IPv6 keeps /48. IPv4-mapped IPv6 is treated as IPv4.
 * Returns null for anything that is not a plain, valid IP literal.
 */
export function truncateIpForLookup(input: string | null | undefined): string | null {
  if (typeof input !== 'string') return null
  const value = input.trim()
  if (!value || value.includes('%') || !isIP(value)) return null
  try {
    const parsed = ipaddr.process(value)
    if (parsed.kind() === 'ipv4') {
      const o = (parsed as ipaddr.IPv4).octets
      return `${o[0]}.${o[1]}.${o[2]}.0`
    }
    const parts = (parsed as ipaddr.IPv6).parts
    return `${parts[0].toString(16)}:${parts[1].toString(16)}:${parts[2].toString(16)}::`
  } catch {
    return null
  }
}

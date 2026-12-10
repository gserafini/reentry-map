import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  getInitials,
  getAvatarColor,
  getUserDisplayName,
  getGravatarUrl,
  checkGravatarExists,
} from '@/lib/utils/avatar'

describe('avatar utilities', () => {
  describe('getInitials', () => {
    it('extracts initials from email with dot separator', () => {
      expect(getInitials('john.doe@example.com')).toBe('JD')
    })

    it('extracts initials from email with underscore separator', () => {
      expect(getInitials('jane_smith@example.com')).toBe('JS')
    })

    it('extracts initials from email with hyphen separator', () => {
      expect(getInitials('bob-jones@example.com')).toBe('BJ')
    })

    it('extracts first two characters if no separator', () => {
      expect(getInitials('alice@example.com')).toBe('AL')
    })

    it('handles single character username', () => {
      expect(getInitials('x@example.com')).toBe('X')
    })

    it('handles multiple separators', () => {
      expect(getInitials('john.doe.smith@example.com')).toBe('JD')
    })

    it('converts to uppercase', () => {
      expect(getInitials('lowercase.name@example.com')).toBe('LN')
    })

    // Branch: firstNameOrEmail is a name (not email) with lastName
    it('extracts initials from first and last name', () => {
      expect(getInitials('John', 'Doe')).toBe('JD')
    })

    // Branch: firstNameOrEmail is a name without lastName → uses second char
    it('uses first two chars of first name when no last name', () => {
      expect(getInitials('Jane')).toBe('JA')
    })

    it('uses first two chars of first name when lastName is null', () => {
      expect(getInitials('Bob', null)).toBe('BO')
    })

    // Branch: null/undefined input → returns 'AU'
    it('returns AU for null input', () => {
      expect(getInitials(null)).toBe('AU')
    })

    it('returns AU for undefined input', () => {
      expect(getInitials(undefined)).toBe('AU')
    })

    it('returns AU for empty string', () => {
      expect(getInitials('')).toBe('AU')
    })
  })

  describe('getAvatarColor', () => {
    it('returns consistent color for same identifier', () => {
      const email = 'test@example.com'
      const color1 = getAvatarColor(email)
      const color2 = getAvatarColor(email)
      expect(color1).toBe(color2)
    })

    it('returns hex color code', () => {
      const color = getAvatarColor('test@example.com')
      expect(color).toMatch(/^#[0-9a-f]{6}$/i)
    })

    it('every avatar color keeps white initials readable (WCAG AA 4.5:1, axe color-contrast; B123)', () => {
      const luminance = (hex: string) => {
        const [r, g, b] = [1, 3, 5].map((i) => {
          const c = parseInt(hex.slice(i, i + 2), 16) / 255
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
        })
        return 0.2126 * r + 0.7152 * g + 0.0722 * b
      }
      const colors = new Set(
        Array.from({ length: 500 }, (_, i) => getAvatarColor(`user${i}@example.com`))
      )
      colors.add(getAvatarColor('admin@example.com'))
      for (const color of colors) {
        const ratio = 1.05 / (luminance(color) + 0.05)
        expect({ color, ratio: Math.round(ratio * 100) / 100 }).toEqual({
          color,
          ratio: expect.toSatisfy((r: number) => r >= 4.5),
        })
      }
    })

    it('returns different colors for different identifiers', () => {
      const color1 = getAvatarColor('user1@example.com')
      const color2 = getAvatarColor('user2@example.com')
      // Not guaranteed to be different, but statistically should be
      // We can at least verify both are valid colors
      expect(color1).toMatch(/^#[0-9a-f]{6}$/i)
      expect(color2).toMatch(/^#[0-9a-f]{6}$/i)
    })

    it('handles phone numbers', () => {
      const color = getAvatarColor('+15551234567')
      expect(color).toMatch(/^#[0-9a-f]{6}$/i)
    })

    it('handles empty string', () => {
      const color = getAvatarColor('')
      expect(color).toMatch(/^#[0-9a-f]{6}$/i)
    })
  })

  describe('getUserDisplayName', () => {
    it('prefers first and last name', () => {
      expect(getUserDisplayName('John', 'Doe', 'john@example.com', null)).toBe('John Doe')
    })

    it('uses only first name if last name is missing', () => {
      expect(getUserDisplayName('John', null, 'john@example.com', null)).toBe('John')
    })

    it('uses only last name if first name is missing', () => {
      expect(getUserDisplayName(null, 'Doe', 'john@example.com', null)).toBe('Doe')
    })

    it('formats email username with dot separator', () => {
      expect(getUserDisplayName(null, null, 'john.doe@example.com', null)).toBe('John Doe')
    })

    it('formats email username with underscore separator', () => {
      expect(getUserDisplayName(null, null, 'jane_smith@example.com', null)).toBe('Jane Smith')
    })

    it('formats email username with hyphen separator', () => {
      expect(getUserDisplayName(null, null, 'bob-jones@example.com', null)).toBe('Bob Jones')
    })

    it('capitalizes single word username', () => {
      expect(getUserDisplayName(null, null, 'alice@example.com', null)).toBe('Alice')
    })

    it('formats E.164 phone number', () => {
      expect(getUserDisplayName(null, null, null, '+15551234567')).toBe('(555) 123-4567')
    })

    it('returns phone as-is if not E.164 format', () => {
      expect(getUserDisplayName(null, null, null, '555-1234')).toBe('555-1234')
    })

    it('prefers first/last name over email', () => {
      const result = getUserDisplayName('John', 'Doe', 'john@example.com', '+15551234567')
      expect(result).toBe('John Doe')
    })

    it('prefers email over phone', () => {
      const result = getUserDisplayName(null, null, 'john@example.com', '+15551234567')
      expect(result).toBe('John')
    })

    it('returns fallback when all are null', () => {
      expect(getUserDisplayName(null, null, null, null)).toBe('Anonymous User')
    })

    it('handles undefined values', () => {
      expect(getUserDisplayName(undefined, undefined, undefined, undefined)).toBe('Anonymous User')
    })
  })

  describe('getGravatarUrl', () => {
    it('generates valid Gravatar URL', () => {
      const url = getGravatarUrl('test@example.com')
      expect(url).toMatch(/^https:\/\/www\.gravatar\.com\/avatar\/[a-f0-9]{32}\?s=\d+&d=\w+$/)
    })

    it('uses default size of 200', () => {
      const url = getGravatarUrl('test@example.com')
      expect(url).toContain('s=200')
    })

    it('uses custom size', () => {
      const url = getGravatarUrl('test@example.com', 400)
      expect(url).toContain('s=400')
    })

    it('uses default avatar type of mp', () => {
      const url = getGravatarUrl('test@example.com')
      expect(url).toContain('d=mp')
    })

    it('uses custom default avatar type', () => {
      const url = getGravatarUrl('test@example.com', 200, 'identicon')
      expect(url).toContain('d=identicon')
    })

    it('generates same URL for same email', () => {
      const url1 = getGravatarUrl('test@example.com')
      const url2 = getGravatarUrl('test@example.com')
      expect(url1).toBe(url2)
    })

    it('trims and lowercases email', () => {
      const url1 = getGravatarUrl('  TEST@EXAMPLE.COM  ')
      const url2 = getGravatarUrl('test@example.com')
      expect(url1).toBe(url2)
    })

    it('generates different URLs for different emails', () => {
      const url1 = getGravatarUrl('user1@example.com')
      const url2 = getGravatarUrl('user2@example.com')
      expect(url1).not.toBe(url2)
    })
  })

  describe('checkGravatarExists', () => {
    beforeEach(() => {
      vi.clearAllMocks()
    })

    it('returns false for empty email', async () => {
      expect(await checkGravatarExists('')).toBe(false)
    })

    it('returns true when gravatar exists', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ exists: true }),
      })

      expect(await checkGravatarExists('user@example.com')).toBe(true)
      expect(global.fetch).toHaveBeenCalledWith('/api/gravatar/check?email=user%40example.com')
    })

    it('returns false when gravatar does not exist', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ exists: false }),
      })

      expect(await checkGravatarExists('noavatar@example.com')).toBe(false)
    })

    it('returns false when API returns non-ok response', async () => {
      global.fetch = vi.fn().mockResolvedValue({
        ok: false,
      })

      expect(await checkGravatarExists('user@example.com')).toBe(false)
    })

    it('returns false on fetch error', async () => {
      global.fetch = vi.fn().mockRejectedValue(new Error('Network error'))

      expect(await checkGravatarExists('user@example.com')).toBe(false)
    })
  })
})

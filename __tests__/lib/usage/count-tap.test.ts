import { afterEach, describe, expect, it, vi } from 'vitest'
import { countPageView, countTap, retireOldAnalyticsStorage } from '@/lib/analytics/usage-taps'

describe('countTap (browser side, F039)', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('sends only the tap name to our own site with sendBeacon', () => {
    const beacon = vi.fn(() => true)
    vi.stubGlobal('navigator', { ...navigator, sendBeacon: beacon })
    countTap('call')
    expect(beacon).toHaveBeenCalledTimes(1)
    const [url, body] = beacon.mock.calls[0] as unknown as [string, Blob]
    expect(url).toBe('/api/usage')
    expect(body).toBeInstanceOf(Blob)
  })
  it('does nothing when the browser asks not to be tracked', () => {
    const beacon = vi.fn(() => true)
    vi.stubGlobal('navigator', { ...navigator, sendBeacon: beacon, doNotTrack: '1' })
    countTap('call')
    expect(beacon).not.toHaveBeenCalled()
  })
})

describe('retireOldAnalyticsStorage', () => {
  const localKeys = [
    'analytics_enabled',
    'analytics_anonymous_id',
    'analytics_user_id',
    'analytics_user_role',
  ]
  const sessionKeys = ['analytics_session_id', 'reentry-search-journey']
  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
    sessionStorage.clear()
  })
  it('removes every old key and leaves other keys alone', () => {
    for (const key of localKeys) localStorage.setItem(key, 'x')
    for (const key of sessionKeys) sessionStorage.setItem(key, 'x')
    localStorage.setItem('theme', 'dark')
    sessionStorage.setItem('other', 'y')
    retireOldAnalyticsStorage()
    for (const key of localKeys) expect(localStorage.getItem(key)).toBeNull()
    for (const key of sessionKeys) expect(sessionStorage.getItem(key)).toBeNull()
    expect(localStorage.getItem('theme')).toBe('dark')
    expect(sessionStorage.getItem('other')).toBe('y')
  })
  it('does not throw when storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(() => retireOldAnalyticsStorage()).not.toThrow()
  })
})

describe('countPageView (browser side, F039)', () => {
  afterEach(() => vi.unstubAllGlobals())
  // jsdom's Blob has no text(); read it the way a browser page would.
  const sent = (beacon: ReturnType<typeof vi.fn>) =>
    new Promise<unknown>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(JSON.parse(String(reader.result)))
      reader.readAsText((beacon.mock.calls[0] as unknown as [string, Blob])[1])
    })

  it('sends the page and the referring page to our own site only', async () => {
    const beacon = vi.fn(() => true)
    vi.stubGlobal('navigator', { ...navigator, sendBeacon: beacon, webdriver: false })
    countPageView('/ca/benicia', 'https://www.google.com/')
    expect(beacon).toHaveBeenCalledTimes(1)
    expect((beacon.mock.calls[0] as unknown as [string])[0]).toBe('/api/usage')
    expect(await sent(beacon)).toEqual({ page: '/ca/benicia', referrer: 'https://www.google.com/' })
  })

  it('sends nothing for Do Not Track, Global Privacy Control or an automated browser', () => {
    const beacon = vi.fn(() => true)
    for (const extra of [
      { doNotTrack: '1' },
      { globalPrivacyControl: true },
      { webdriver: true },
    ]) {
      vi.stubGlobal('navigator', { ...navigator, sendBeacon: beacon, webdriver: false, ...extra })
      countPageView('/ca/benicia', '')
    }
    expect(beacon).not.toHaveBeenCalled()
  })
})

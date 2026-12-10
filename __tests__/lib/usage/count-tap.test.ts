import { afterEach, describe, expect, it, vi } from 'vitest'
import { countTap } from '@/lib/analytics/usage-taps'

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

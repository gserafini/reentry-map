import { describe, expect, it } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { buildSshArgs, filterPublicUrls } from '../../scripts/recheck-unreachable-via-mac.mjs'

describe('recheck-unreachable-via-mac hardening', () => {
  const kh = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'kh-')), 'known_hosts')
  fs.writeFileSync(kh, '')

  it('requires strict host-key checking with an explicit known_hosts file', () => {
    const args = buildSshArgs({
      RECHECK_MAC_SSH_TARGET: 'user@host.example',
      RECHECK_MAC_KNOWN_HOSTS: kh,
    })
    const joined = args.join(' ')
    expect(joined).toContain('StrictHostKeyChecking=yes')
    expect(joined).toContain(`UserKnownHostsFile=${kh}`)
    expect(joined).not.toContain('StrictHostKeyChecking=no')
    expect(args.at(-1)).toBe('user@host.example')
  })

  it('fails clearly when config is missing', () => {
    expect(() => buildSshArgs({ RECHECK_MAC_KNOWN_HOSTS: kh })).toThrow(/RECHECK_MAC_SSH_TARGET/)
    expect(() => buildSshArgs({ RECHECK_MAC_SSH_TARGET: 'a@b' })).toThrow(/RECHECK_MAC_KNOWN_HOSTS/)
    expect(() =>
      buildSshArgs({ RECHECK_MAC_SSH_TARGET: 'a@b', RECHECK_MAC_KNOWN_HOSTS: '/nonexistent/kh' })
    ).toThrow(/ssh-keyscan|known_hosts/i)
    expect(() =>
      buildSshArgs({ RECHECK_MAC_SSH_TARGET: '-oProxyCommand=x', RECHECK_MAC_KNOWN_HOSTS: kh })
    ).toThrow(/RECHECK_MAC_SSH_TARGET/)
  })

  it('skips non-public URLs before dispatch', async () => {
    const { allowed, rejected } = await filterPublicUrls([
      'http://127.0.0.1/',
      'http://192.168.1.1/',
      'file:///etc/passwd',
      'http://100.100.1.1:8080/',
    ])
    expect(allowed).toEqual([])
    expect(rejected).toHaveLength(4)
  })
})

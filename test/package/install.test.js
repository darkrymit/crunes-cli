import { describe, it, expect, vi, beforeEach } from 'vitest'
import fs from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { extract as tarExtract } from 'tar'

vi.mock('node:fs/promises')
vi.mock('node:child_process', () => ({ execFile: vi.fn() }))
vi.mock('tar', () => ({ extract: vi.fn() }))
vi.mock('../../src/package/registry.js', () => ({
  loadRegistry: vi.fn(),
  removePackage:  vi.fn(),
}))
vi.mock('../../src/core/config.js', () => ({ loadConfig: vi.fn() }))

import { uninstallPackage, classifySource, downloadGitHub } from '../../src/package/install.js'
import { loadRegistry, removePackage } from '../../src/package/registry.js'

beforeEach(() => {
  vi.clearAllMocks()
  removePackage.mockResolvedValue()
})

describe('uninstallPackage', () => {
  it('deletes the cache directory for a remote plugin', async () => {
    loadRegistry.mockResolvedValue({
      plugins: { 'mkt@plug': { path: '/store/cache/plug', local: false } },
    })
    fs.lstat.mockResolvedValue({ isSymbolicLink: () => false })
    fs.rm.mockResolvedValue()

    await uninstallPackage('plugin', 'mkt@plug', null)

    expect(fs.rm).toHaveBeenCalledWith('/store/cache/plug', { recursive: true, force: true })
  })

  it('does NOT delete the source directory for a local plugin', async () => {
    loadRegistry.mockResolvedValue({
      plugins: { 'mkt@plug': { path: '/projects/my-plugin', local: true } },
    })
    fs.rm.mockResolvedValue()

    await uninstallPackage('plugin', 'mkt@plug', null)

    expect(fs.rm).not.toHaveBeenCalled()
    expect(fs.lstat).not.toHaveBeenCalled()
  })

  it('throws when the plugin is not installed', async () => {
    loadRegistry.mockResolvedValue({ plugins: {} })

    await expect(uninstallPackage('plugin', 'mkt@missing', null))
      .rejects.toThrow('not installed')
  })
})

describe('classifySource', () => {
  it('parses github:owner/repo#subpath into github type and subpath', () => {
    expect(classifySource('github:darkrymit/crunes-plugins#plugins/token')).toEqual({
      type: 'github',
      resolved: 'https://github.com/darkrymit/crunes-plugins',
      subpath: 'plugins/token',
    })
  })

  it('parses bare owner/repo without subpath', () => {
    expect(classifySource('darkrymit/crunes-plugins')).toEqual({
      type: 'github',
      resolved: 'https://github.com/darkrymit/crunes-plugins',
    })
  })
})

describe('downloadGitHub', () => {
  it('uses git clone --depth=1 first and skips HTTP fetch on success', async () => {
    execFile.mockImplementation((_cmd, _args, cb) => cb(null, { stdout: '', stderr: '' }))
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    await downloadGitHub('https://github.com/darkrymit/crunes-plugins', '/tmp/dest')

    expect(execFile).toHaveBeenCalledWith(
      'git',
      ['clone', '--depth=1', 'https://github.com/darkrymit/crunes-plugins.git', '/tmp/dest'],
      expect.any(Function)
    )
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockRestore()
  })

  it('falls back to archive/HEAD.tar.gz when git clone fails', async () => {
    execFile.mockImplementation((_cmd, _args, cb) => cb(new Error('spawn git ENOENT')))
    fs.rm.mockResolvedValue()
    fs.mkdir.mockResolvedValue()
    fs.writeFile.mockResolvedValue()
    tarExtract.mockResolvedValue()
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
    })

    await downloadGitHub('https://github.com/darkrymit/crunes-plugins', '/tmp/dest')

    expect(fetchSpy).toHaveBeenCalledWith(
      'https://github.com/darkrymit/crunes-plugins/archive/HEAD.tar.gz',
      { headers: { 'User-Agent': 'crunes-cli' } }
    )
    expect(tarExtract).toHaveBeenCalled()
    fetchSpy.mockRestore()
  })
})

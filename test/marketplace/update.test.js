import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import os from 'node:os'
import path from 'node:path'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { handler as updateHandler } from '../../src/marketplace/commands/update.js'
import { addMarketplace, updateMarketplace, removeMarketplace, fetchMarketplaceViaGit } from '../../src/marketplace/marketplace.js'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'

let store, localMkt

const readRegistry = () => JSON.parse(readFileSync(path.join(store, 'marketplaces.json'), 'utf8')).marketplaces

beforeEach(() => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'crunes-marketplace-update-'))
  store = path.join(dir, 'store')
  localMkt = path.join(dir, 'local-mkt')
  process.env.CRUNES_STORE = store
  mkdirSync(store)
  mkdirSync(localMkt)
  // A local marketplace is always read fresh, so updating it needs no network.
  writeFileSync(path.join(store, 'marketplaces.json'), JSON.stringify({
    format: '1',
    marketplaces: {
      'local-mkt': { source: localMkt },
      'gh-mkt': { source: 'owner/repo' },
    },
  }))
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('marketplace update', () => {
  it('updates every configured marketplace by name when no argument is given', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'))

    await updateHandler({})

    const out = log.mock.calls.flat().join('\n')
    const err = error.mock.calls.flat().join('\n')
    expect(out).toContain('Updated: local-mkt')
    expect(out + err).not.toContain('[object Object]')
    expect(err).not.toContain('not configured')
  })

  it('accepts a marketplace source as well as its name', async () => {
    await expect(updateMarketplace(localMkt)).resolves.toBeUndefined()
    await expect(updateMarketplace('local-mkt')).resolves.toBeUndefined()
  })

  it('removes a marketplace given its source in either github form', async () => {
    await removeMarketplace('github:owner/repo')
    expect(Object.keys(readRegistry())).toEqual(['local-mkt'])
  })

  it('still rejects a marketplace that is neither a configured name nor source', async () => {
    await expect(updateMarketplace('nobody/nothing')).rejects.toThrow(/is not configured/)
    await expect(removeMarketplace('missing')).rejects.toThrow(/is not configured/)
  })

  it('fetches .crunes-package/marketplace.json via sparse git clone when GitHub raw fetch returns 404', async () => {
    const srcRepo = path.join(path.dirname(localMkt), 'git-mkt')
    mkdirSync(path.join(srcRepo, '.crunes-package'), { recursive: true })
    writeFileSync(path.join(srcRepo, '.crunes-package', 'marketplace.json'), JSON.stringify({
      format: '1',
      name: 'priv-mkt',
      plugins: [],
    }))
    execFileSync('git', ['init', '-b', 'main'], { cwd: srcRepo })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: srcRepo })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: srcRepo })
    execFileSync('git', ['add', '.crunes-package/marketplace.json'], { cwd: srcRepo })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: srcRepo })

    const parsed = await fetchMarketplaceViaGit(srcRepo)
    expect(parsed.name).toBe('priv-mkt')

    vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false, status: 404 })
    // Git looks for GitHub in an empty folder, so the missing repository is found missing without the network.
    vi.stubEnv('GIT_CONFIG_COUNT', '1')
    vi.stubEnv('GIT_CONFIG_KEY_0', `url.${pathToFileURL(store).href}/.insteadOf`)
    vi.stubEnv('GIT_CONFIG_VALUE_0', 'https://github.com/')
    await expect(addMarketplace('nonexistent-owner-xyz/nonexistent-repo-xyz')).rejects.toThrow(/HTTP 404/)
  })
})

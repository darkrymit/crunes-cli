import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  getCachePluginDir,
  listCacheBuckets,
  resolveKey, clearCacheBucket, deleteCacheKey, deleteCacheBucket,
} from '../../src/cache/index.js'

const PLUGIN_ID  = 'my-plugin@1.0.0'

describe('cache path helpers', () => {
  let tmp
  beforeEach(async () => { tmp = await mkdtemp(join(tmpdir(), 'crunes-cache-')); process.env.CRUNES_STORE = tmp })
  afterEach(async () => { delete process.env.CRUNES_STORE; await rm(tmp, { recursive: true, force: true }) })

  it('getCachePluginDir', () => {
    expect(getCachePluginDir(PLUGIN_ID)).toBe(join(tmp, 'cache', 'plugins', PLUGIN_ID))
  })
})

describe('cache index', () => {
  let tmp
  beforeEach(async () => { tmp = await mkdtemp(join(tmpdir(), 'crunes-cache-')); process.env.CRUNES_STORE = tmp })
  afterEach(async () => { delete process.env.CRUNES_STORE; await rm(tmp, { recursive: true, force: true }) })

  it('listCacheBuckets returns array with key field', async () => {
    const bucketPath = join(tmp, 'cache', 'plugins', PLUGIN_ID, 'default')
    await mkdir(bucketPath, { recursive: true })
    const list = await listCacheBuckets(tmp)
    expect(list).toHaveLength(1)
    expect(list[0].key).toMatch(/^default-[0-9a-f]{8}$/)
    expect(list[0].path).toBe(bucketPath)
  })

  it('lists what is kept for this project and for every project, or only one plugin', async () => {
    await mkdir(join(tmp, 'project', '.crunes', 'caches', 'project', 'own'), { recursive: true })
    await writeFile(join(tmp, 'project', '.crunes', 'config.json'), '{}')
    await mkdir(join(tmp, 'project', '.crunes', 'caches', 'plugins', 'plugin-a', 'here'), { recursive: true })
    await mkdir(join(tmp, 'cache', 'plugins', 'plugin-b', 'everywhere'), { recursive: true })
    const names = async options => (await listCacheBuckets(join(tmp, 'project'), options)).map(b => `${b.scope} ${b.name}`)
    expect(await names()).toEqual(['local own', 'local-plugin here', 'global-plugin everywhere'])
    expect(await names({ plugin: true })).toEqual(['local-plugin here', 'global-plugin everywhere'])
    expect(await names({ plugin: 'plugin-b' })).toEqual(['global-plugin everywhere'])
  })

  it('listCacheBuckets() returns all entries', async () => {
    const p1 = join(tmp, 'cache', 'plugins', 'plugin-a', 'a')
    const p2 = join(tmp, 'cache', 'plugins', 'plugin-b', 'b')
    await mkdir(p1, { recursive: true })
    await mkdir(p2, { recursive: true })
    const list = await listCacheBuckets(tmp)
    expect(list).toHaveLength(2)
  })
})

describe('cache index — management operations', () => {
  let tmp
  beforeEach(async () => { tmp = await mkdtemp(join(tmpdir(), 'crunes-cache-')); process.env.CRUNES_STORE = tmp })
  afterEach(async () => { delete process.env.CRUNES_STORE; await rm(tmp, { recursive: true, force: true }) })

  // resolveKey
  it('resolveKey returns exact key when it exists', async () => {
    const p = join(tmp, 'cache', 'plugins', PLUGIN_ID, 'default')
    await mkdir(p, { recursive: true })
    const key = (await listCacheBuckets(tmp))[0].key
    expect(resolveKey(key, { [key]: {} })).toBe(key)
  })

  it('resolveKey matches by prefix', async () => {
    const p = join(tmp, 'cache', 'plugins', PLUGIN_ID, 'default')
    await mkdir(p, { recursive: true })
    const key = (await listCacheBuckets(tmp))[0].key
    expect(resolveKey(key.slice(0, 10), { [key]: {} })).toBe(key)
  })

  it('resolveKey throws on no match', async () => {
    expect(() => resolveKey('nope', {})).toThrow('No cache bucket matching "nope".')
  })

  it('resolveKey throws on ambiguous prefix', () => {
    expect(() => resolveKey('a', { 'a-1': {}, 'a-2': {} })).toThrow('Ambiguous')
  })

  // clearCacheBucket
  it('clearCacheBucket removes expired key files and returns count', async () => {
    const { writeFile: wf, mkdir: mk } = await import('node:fs/promises')
    const bucketPath = join(tmp, 'cache', 'plugins', PLUGIN_ID, 'default')
    await mk(bucketPath, { recursive: true })
    await wf(join(bucketPath, 'expired.json'), JSON.stringify({ value: 1, expiresAt: Date.now() - 1000 }))
    await wf(join(bucketPath, 'live.json'), JSON.stringify({ value: 2, expiresAt: Date.now() + 60000 }))
    await wf(join(bucketPath, 'noexpiry.json'), JSON.stringify({ value: 3, expiresAt: null }))
    await mkdir(bucketPath, { recursive: true })
    const key = (await listCacheBuckets(tmp))[0].key
    const result = await clearCacheBucket(key, tmp)
    expect(result.removed).toBe(1)
    expect(result.name).toBe('default')
    const { readdir: rd } = await import('node:fs/promises')
    const remaining = await rd(bucketPath)
    expect(remaining).not.toContain('expired.json')
    expect(remaining).toContain('live.json')
    expect(remaining).toContain('noexpiry.json')
  })

  // deleteCacheKey
  it('deleteCacheKey removes the key file', async () => {
    const { writeFile: wf, mkdir: mk, access } = await import('node:fs/promises')
    const bucketPath = join(tmp, 'cache', 'plugins', PLUGIN_ID, 'default')
    await mk(bucketPath, { recursive: true })
    await wf(join(bucketPath, 'mykey.json'), JSON.stringify({ value: 42, expiresAt: null }))
    await mkdir(bucketPath, { recursive: true })
    const key = (await listCacheBuckets(tmp))[0].key
    await deleteCacheKey(key, 'mykey', tmp)
    await expect(access(join(bucketPath, 'mykey.json'))).rejects.toThrow()
  })

  it('deleteCacheKey throws when key file does not exist', async () => {
    const { mkdir: mk } = await import('node:fs/promises')
    const bucketPath = join(tmp, 'cache', 'plugins', PLUGIN_ID, 'default')
    await mk(bucketPath, { recursive: true })
    await mkdir(bucketPath, { recursive: true })
    const key = (await listCacheBuckets(tmp))[0].key
    await expect(deleteCacheKey(key, 'missing', tmp)).rejects.toThrow('Key "missing" not found')
  })

  // deleteCacheBucket
  it('deleteCacheBucket removes the folder', async () => {
    const { mkdir: mk, access } = await import('node:fs/promises')
    const bucketPath = join(tmp, 'cache', 'plugins', PLUGIN_ID, 'default')
    await mk(bucketPath, { recursive: true })
    await mkdir(bucketPath, { recursive: true })
    const key = (await listCacheBuckets(tmp))[0].key
    const result = await deleteCacheBucket(key, tmp)
    expect(result.name).toBe('default')
    await expect(access(bucketPath)).rejects.toThrow()
    expect(await listCacheBuckets(tmp)).toHaveLength(0)
  })
})

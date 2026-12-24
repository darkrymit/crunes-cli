import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, mkdir, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listCacheBuckets } from '../../../src/cache/index.js'
import { handler } from '../../../src/cache/commands/delete.js'

const PLUGIN_ID = 'my-plugin@1.0.0'

describe('cache delete handler', () => {
  let tmp
  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), 'crunes-cache-cmd-'))
    process.env.CRUNES_STORE = tmp
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })
  afterEach(async () => {
    delete process.env.CRUNES_STORE
    vi.restoreAllMocks()
    await rm(tmp, { recursive: true, force: true })
  })

  it('deletes the bucket directory and prints confirmation (yes: true)', async () => {
    const bucketPath = join(tmp, 'cache', 'plugins', PLUGIN_ID, 'default')
    await mkdir(bucketPath, { recursive: true })
    const id = (await listCacheBuckets(tmp))[0].key
    await handler({ id, yes: true, projectDir: tmp })
    await expect(access(bucketPath)).rejects.toThrow()
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('Deleted cache bucket'))
    expect(await listCacheBuckets(tmp)).toHaveLength(0)
  })

  it('exits 1 on unknown id', async () => {
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('exit') })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(handler({ id: 'nope', yes: true, projectDir: tmp })).rejects.toThrow('exit')
    exitSpy.mockRestore()
  })
})

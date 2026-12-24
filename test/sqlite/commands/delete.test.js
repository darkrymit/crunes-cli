import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm, mkdir, writeFile, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listSqliteDbs } from '../../../src/sqlite/index.js'
import { handler } from '../../../src/sqlite/commands/delete.js'

const PLUGIN_ID = 'my-plugin@1.0.0'

describe('sqlite delete handler', () => {
  let tmp
  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), 'crunes-sqlite-cmd-'))
    process.env.CRUNES_STORE = tmp
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })
  afterEach(async () => {
    delete process.env.CRUNES_STORE
    vi.restoreAllMocks()
    await rm(tmp, { recursive: true, force: true })
  })

  it('deletes the .sqlite file and deregisters (yes: true)', async () => {
    const dbPath = join(tmp, 'sqlite', 'plugins', PLUGIN_ID, 'notes.sqlite')
    await mkdir(join(tmp, 'sqlite', 'plugins', PLUGIN_ID), { recursive: true })
    await writeFile(dbPath, '')
    const id = (await listSqliteDbs(tmp))[0].key
    await handler({ id, yes: true, projectDir: tmp })
    await expect(access(dbPath)).rejects.toThrow()
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('Deleted SQLite database'))
    expect(await listSqliteDbs(tmp)).toHaveLength(0)
  })

  it('exits 1 on unknown id', async () => {
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('exit') })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(handler({ id: 'nope', yes: true, projectDir: tmp })).rejects.toThrow('exit')
    exitSpy.mockRestore()
  })
})

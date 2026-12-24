import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  getSqlitePluginDir,
  listSqliteDbs,
  resolveKey, deleteSqliteDb, querySqliteDb,
} from '../../src/sqlite/index.js'

/** A database file, unless there is one. */
async function touch(file) {
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, '', { flag: 'a' })
}

const PLUGIN_ID = 'my-plugin@1.0.0'

describe('sqlite path helpers', () => {
  let tmp
  beforeEach(async () => { tmp = await mkdtemp(join(tmpdir(), 'crunes-sqlite-')); process.env.CRUNES_STORE = tmp })
  afterEach(async () => { delete process.env.CRUNES_STORE; await rm(tmp, { recursive: true, force: true }) })

  it('getSqlitePluginDir', () => {
    expect(getSqlitePluginDir(PLUGIN_ID)).toBe(join(tmp, 'sqlite', 'plugins', PLUGIN_ID))
  })
})

describe('sqlite index', () => {
  let tmp
  beforeEach(async () => { tmp = await mkdtemp(join(tmpdir(), 'crunes-sqlite-')); process.env.CRUNES_STORE = tmp })
  afterEach(async () => { delete process.env.CRUNES_STORE; await rm(tmp, { recursive: true, force: true }) })

  it('listSqliteDbs returns array with key field', async () => {
    const dbPath = join(tmp, 'sqlite', 'plugins', PLUGIN_ID, 'default.sqlite')
    await touch(dbPath)
    const list = await listSqliteDbs(tmp)
    expect(list).toHaveLength(1)
    expect(list[0].key).toMatch(/^default-[0-9a-f]{8}$/)
    expect(list[0].path).toBe(dbPath)
  })

  it('listSqliteDbs() returns all entries', async () => {
    const p1 = join(tmp, 'sqlite', 'plugins', 'plugin-a', 'a.sqlite')
    const p2 = join(tmp, 'sqlite', 'plugins', 'plugin-b', 'b.sqlite')
    await touch(p1)
    await touch(p2)
    expect(await listSqliteDbs(tmp)).toHaveLength(2)
  })
})

describe('sqlite index — management operations', () => {
  let tmp
  beforeEach(async () => { tmp = await mkdtemp(join(tmpdir(), 'crunes-sqlite-')); process.env.CRUNES_STORE = tmp })
  afterEach(async () => { delete process.env.CRUNES_STORE; await rm(tmp, { recursive: true, force: true }) })

  // resolveKey
  it('resolveKey returns exact key when it exists', async () => {
    const dbPath = join(tmp, 'sqlite', 'plugins', PLUGIN_ID, 'default.sqlite')
    await touch(dbPath)
    const key = (await listSqliteDbs(tmp))[0].key
    expect(resolveKey(key, { [key]: {} })).toBe(key)
  })

  it('resolveKey matches by prefix', async () => {
    const dbPath = join(tmp, 'sqlite', 'plugins', PLUGIN_ID, 'default.sqlite')
    await touch(dbPath)
    const key = (await listSqliteDbs(tmp))[0].key
    expect(resolveKey(key.slice(0, 10), { [key]: {} })).toBe(key)
  })

  it('resolveKey throws on no match', () => {
    expect(() => resolveKey('nope', {})).toThrow('No SQLite database matching "nope".')
  })

  it('resolveKey throws on ambiguous prefix', () => {
    expect(() => resolveKey('a', { 'a-1': {}, 'a-2': {} })).toThrow('Ambiguous')
  })

  // deleteSqliteDb
  it('deleteSqliteDb removes the .sqlite file', async () => {
    const { mkdir: mk, access, writeFile: wf } = await import('node:fs/promises')
    const dbPath = join(tmp, 'sqlite', 'plugins', PLUGIN_ID, 'default.sqlite')
    await mk(join(tmp, 'sqlite', 'plugins', PLUGIN_ID), { recursive: true })
    await wf(dbPath, '')
    await touch(dbPath)
    const key = (await listSqliteDbs(tmp))[0].key
    const result = await deleteSqliteDb(key, tmp)
    expect(result.name).toBe('default')
    await expect(access(dbPath)).rejects.toThrow()
    expect(await listSqliteDbs(tmp)).toHaveLength(0)
  })

  it('deleteSqliteDb ignores missing WAL/SHM sidecars', async () => {
    const { mkdir: mk, writeFile: wf } = await import('node:fs/promises')
    const dbPath = join(tmp, 'sqlite', 'plugins', PLUGIN_ID, 'default.sqlite')
    await mk(join(tmp, 'sqlite', 'plugins', PLUGIN_ID), { recursive: true })
    await wf(dbPath, '')
    await touch(dbPath)
    const key = (await listSqliteDbs(tmp))[0].key
    await expect(deleteSqliteDb(key, tmp)).resolves.not.toThrow()
  })

  // querySqliteDb
  it('querySqliteDb returns rows from a SQLite database', async () => {
    const { DatabaseSync } = await import('node:sqlite')
    const { mkdir: mk } = await import('node:fs/promises')
    const dbPath = join(tmp, 'sqlite', 'plugins', PLUGIN_ID, 'notes.sqlite')
    await mk(join(tmp, 'sqlite', 'plugins', PLUGIN_ID), { recursive: true })
    const db = new DatabaseSync(dbPath)
    db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, val TEXT)")
    db.exec("INSERT INTO t VALUES (1, 'hello')")
    db.close()
    await touch(dbPath)
    const key = (await listSqliteDbs(tmp))[0].key
    const rows = await querySqliteDb(key, 'SELECT * FROM t', tmp)
    expect(rows).toEqual([{ id: 1, val: 'hello' }])
  })

  it('querySqliteDb returns empty array when no rows match', async () => {
    const { DatabaseSync } = await import('node:sqlite')
    const { mkdir: mk } = await import('node:fs/promises')
    const dbPath = join(tmp, 'sqlite', 'plugins', PLUGIN_ID, 'empty.sqlite')
    await mk(join(tmp, 'sqlite', 'plugins', PLUGIN_ID), { recursive: true })
    const db = new DatabaseSync(dbPath)
    db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY)")
    db.close()
    await touch(dbPath)
    const key = (await listSqliteDbs(tmp))[0].key
    expect(await querySqliteDb(key, 'SELECT * FROM t', tmp)).toEqual([])
  })
})

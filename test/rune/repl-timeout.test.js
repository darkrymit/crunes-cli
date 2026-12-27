import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadConfig } from '../../src/core/config.js'
import { validateManifest } from '../../src/package/manifest.js'
import { resolveRuneEntry, runRune } from '../../src/rune/resolver.js'

const KEY = 'mp@p:shell'
const manifest = repl => ({
  format: '1', kind: 'plugin', name: 'p', version: '1.0.0',
  runes: { shell: { run: 'src/index.rune.js', repl: { command: 'src/index.rune.js', ...repl } } },
})

describe('repl.timeout', () => {
  let dir, prevStore

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'crunes-repl-timeout-'))
    prevStore = process.env.CRUNES_STORE
    process.env.CRUNES_STORE = join(dir, 'store')
    mkdirSync(join(dir, 'store'))
    mkdirSync(join(dir, '.crunes'))
    mkdirSync(join(dir, 'plugin'), { recursive: true })
    writeFileSync(join(dir, 'store', 'packages.json'), JSON.stringify({ format: '1', plugins: { 'mp@p': { path: join(dir, 'plugin') } } }))
  })

  afterEach(() => {
    if (prevStore === undefined) delete process.env.CRUNES_STORE
    else process.env.CRUNES_STORE = prevStore
    rmSync(dir, { recursive: true, force: true })
  })

  async function timeoutOf(key, { plugin, runes = {} }) {
    mkdirSync(join(dir, 'plugin', '.crunes-package'), { recursive: true })
    writeFileSync(join(dir, 'plugin', '.crunes-package', 'manifest.json'), JSON.stringify(manifest(plugin)))
    writeFileSync(join(dir, '.crunes', 'config.json'), JSON.stringify({ runes, plugins: { 'mp@p': true } }))
    return (await resolveRuneEntry(dir, loadConfig(dir), key)).timeout
  }

  it('comes from the plugin, by full or bare key', async () => {
    expect(await timeoutOf(KEY, { plugin: { timeout: 30 } })).toBe(30)
    expect(await timeoutOf('shell', { plugin: { timeout: 30 } })).toBe(30)
    expect(await timeoutOf(KEY, { plugin: {} })).toBeUndefined()
  })

  it('is overridden by the project, by full or bare key', async () => {
    const runes = { [KEY]: { repl: { timeout: 5 } } }
    expect(await timeoutOf(KEY, { plugin: { timeout: 30 }, runes })).toBe(5)
    expect(await timeoutOf('shell', { plugin: { timeout: 30 }, runes })).toBe(5)
  })

  it('comes from the entry of a project rune', async () => {
    const runes = { mine: { run: 'm.rune.js', repl: { command: 'm.rune.js', timeout: 7 } } }
    expect(await timeoutOf('mine', { plugin: {}, runes })).toBe(7)
  })

  it('must be a positive number of seconds, in a config and in a manifest', async () => {
    await expect(timeoutOf(KEY, { plugin: {}, runes: { [KEY]: { repl: { timeout: '5' } } } })).rejects.toThrow(/repl\.timeout must be a number of seconds/)
    await expect(timeoutOf('m', { plugin: {}, runes: { m: { run: 'm.rune.js', repl: { command: 'm.rune.js', timeout: 0 } } } })).rejects.toThrow(/repl\.timeout/)
    expect(() => validateManifest(manifest({ timeout: -1 }))).toThrow(/repl\.timeout must be a number of seconds/)
  })

  it("run.timeout in a plugin's manifest stops its rune", async () => {
    const m = manifest({})
    m.runes.shell.run = { command: 'src/index.rune.js', timeout: 0.5 }
    mkdirSync(join(dir, 'plugin', 'src'))
    writeFileSync(join(dir, 'plugin', 'src', 'index.rune.js'), 'export async function run() { await new Promise(() => {}) }')
    mkdirSync(join(dir, 'plugin', '.crunes-package'), { recursive: true })
    writeFileSync(join(dir, 'plugin', '.crunes-package', 'manifest.json'), JSON.stringify(m))
    writeFileSync(join(dir, '.crunes', 'config.json'), JSON.stringify({ plugins: { 'mp@p': true } }))
    await expect(runRune(dir, loadConfig(dir), 'shell', [])).rejects.toThrow('timed out after 0.5s')

    m.runes.shell.run.timeout = 0
    expect(() => validateManifest(m)).toThrow(/run\.timeout must be a number of seconds/)
  })

  it('run.timeout stays unavailable to a plugin override', async () => {
    await expect(timeoutOf(KEY, { plugin: {}, runes: { [KEY]: { run: { timeout: 5 } } } })).rejects.toThrow(/unknown field "timeout"/)
  })
})

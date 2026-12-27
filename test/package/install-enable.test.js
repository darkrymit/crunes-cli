import { describe, it, expect, beforeEach } from 'vitest'
import os from 'node:os'
import path from 'node:path'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { installPackage } from '../../src/package/install.js'

let store, project, source
const provenance = { marketplaceName: 'mkt', name: 'plug', version: '1.0.0' }

beforeEach(() => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'crunes-install-enable-'))
  store = path.join(dir, 'store')
  project = path.join(dir, 'project')
  source = path.join(dir, 'plug')
  process.env.CRUNES_STORE = store
  mkdirSync(store)
  mkdirSync(project)
  mkdirSync(path.join(source, '.crunes-package'), { recursive: true })
  mkdirSync(path.join(source, 'src'))
  writeFileSync(path.join(source, 'src/index.rune.js'), 'export function run() {}')
  writeFileSync(path.join(source, '.crunes-package', 'manifest.json'), JSON.stringify({
    format: '1', kind: 'plugin',
    runes: { plug: { run: { command: 'src/index.rune.js', permissions: { allow: [], deny: [] } } } },
  }))
})

const globalConfig = () => path.join(store, 'config.json')
const readGlobal = () => JSON.parse(readFileSync(globalConfig(), 'utf8'))
const install = (global) => installPackage(source, project, provenance, { yes: true, global })

describe('installPackage enabling', () => {
  it('creates the global config when -g is used and none exists', async () => {
    await install(true)
    expect(readGlobal()).toEqual({ runes: {}, plugins: { 'mkt@plug': true } })
  })

  it('keeps what an existing global config holds', async () => {
    writeFileSync(globalConfig(), JSON.stringify({ runes: { a: { run: {} } }, plugins: { 'x@y': true } }))
    await install(true)
    expect(readGlobal()).toEqual({ runes: { a: { run: {} } }, plugins: { 'x@y': true, 'mkt@plug': true } })
  })

  it('fails and leaves an invalid global config untouched', async () => {
    writeFileSync(globalConfig(), '{ broken')
    await expect(install(true)).rejects.toThrow()
    expect(readFileSync(globalConfig(), 'utf8')).toBe('{ broken')
  })

  it('repairs an earlier install that was registered but never enabled', async () => {
    await install(false)
    expect(existsSync(globalConfig())).toBe(false)
    await install(true)
    expect(readGlobal().plugins).toEqual({ 'mkt@plug': true })
  })

  it('creates no project config for a rootless install without -g', async () => {
    await install(false)
    expect(existsSync(path.join(project, '.crunes'))).toBe(false)
  })

  it('leaves project and global configs untouched on update when enable is false', async () => {
    await install(true)
    const projCrunes = path.join(project, '.crunes')
    mkdirSync(projCrunes, { recursive: true })
    const projConfigPath = path.join(projCrunes, 'config.json')
    writeFileSync(projConfigPath, JSON.stringify({ runes: {} }))
    await installPackage(source, project, { ...provenance, version: '1.0.1' }, { yes: true, enable: false })
    expect(JSON.parse(readFileSync(projConfigPath, 'utf8'))).toEqual({ runes: {} })
    expect(readGlobal()).toEqual({ runes: {}, plugins: { 'mkt@plug': true } })
  })
})

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import os from 'node:os'
import path from 'node:path'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { loadConfig, ROOTLESS, LAYER } from '../../src/core/config.js'
import { ensureProjectIdentity } from '../../src/project/index.js'

let dir, store, prevStore, prevNoGlobal

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'crunes-load-'))
  store = path.join(dir, 'store')
  mkdirSync(store, { recursive: true })
  prevStore = process.env.CRUNES_STORE
  prevNoGlobal = process.env.CRUNES_NO_GLOBAL
  process.env.CRUNES_STORE = store
  delete process.env.CRUNES_NO_GLOBAL
})

afterEach(() => {
  process.env.CRUNES_STORE = prevStore
  if (prevNoGlobal === undefined) delete process.env.CRUNES_NO_GLOBAL
  else process.env.CRUNES_NO_GLOBAL = prevNoGlobal
})

const writeGlobal = obj => writeFileSync(path.join(store, 'config.json'), JSON.stringify(obj))
const writeProject = (root, obj) => {
  mkdirSync(path.join(root, '.crunes'), { recursive: true })
  writeFileSync(path.join(root, '.crunes', 'config.json'), JSON.stringify(obj))
}

describe('loadConfig layering', () => {
  it('returns the global layer alone and marks rootless when no project config exists', () => {
    writeGlobal({ runes: { serve: { run: 'runes/serve.rune.js' } } })
    const config = loadConfig(dir)
    expect(config[ROOTLESS]).toBe(true)
    expect(config.runes.serve.run.command.replace(/\\/g, '/')).toBe(path.join(store, 'runes/serve.rune.js').replace(/\\/g, '/'))
  })

  it('is not rootless once a project config exists', () => {
    writeGlobal({ runes: { serve: { run: 'runes/serve.rune.js' } } })
    writeProject(dir, { runes: {} })
    expect(loadConfig(dir)[ROOTLESS]).toBe(false)
  })

  it('lets the project layer override a global rune var while keeping the global path', () => {
    writeGlobal({ runes: { serve: { run: 'runes/serve.rune.js', vars: { port: 3000 } } } })
    writeProject(dir, { runes: { serve: { vars: { port: 4000 } } } })
    const config = loadConfig(dir)
    expect(config.runes.serve.run.command.replace(/\\/g, '/')).toBe(path.join(store, 'runes/serve.rune.js').replace(/\\/g, '/'))
    expect(config.runes.serve.vars).toEqual({ port: 4000 })
  })

  it('lets the project layer disable a globally-enabled plugin', () => {
    writeGlobal({ plugins: { 'mp@plug': true } })
    writeProject(dir, { plugins: { 'mp@plug': false } })
    expect(loadConfig(dir).plugins).toEqual({ 'mp@plug': false })
  })

  it('tags the winning layer for display', () => {
    writeGlobal({ runes: { serve: { run: 'runes/serve.rune.js' } } })
    writeProject(dir, { runes: {} })
    expect(loadConfig(dir).runes.serve[LAYER]).toBe('global')
  })

  it('skips the global layer entirely under CRUNES_NO_GLOBAL', () => {
    process.env.CRUNES_NO_GLOBAL = '1'
    writeGlobal({ runes: { serve: { run: 'runes/serve.rune.js' } } })
    writeProject(dir, { runes: {} })
    expect(loadConfig(dir).runes.serve).toBeUndefined()
  })

  it('treats a missing global config as normal, not an error', () => {
    writeProject(dir, { runes: {} })
    expect(() => loadConfig(dir)).not.toThrow()
  })

  it('hard-errors on invalid global JSON rather than silently dropping the layer', () => {
    writeFileSync(path.join(store, 'config.json'), '{ not json')
    writeProject(dir, { runes: {} })
    expect(() => loadConfig(dir)).toThrow(/config\.json is invalid JSON/)
  })
})

describe('loadConfig — extending a list instead of rewriting it', () => {
  const writeLocal = obj => writeFileSync(path.join(dir, '.crunes', 'config.local.json'), JSON.stringify(obj))
  const rune = (permissions, vars) => ({ runes: { r: { run: { command: 'r.rune.js', permissions }, vars } } })

  it('keeps an inherited deny when a higher layer sets only allow', () => {
    writeProject(dir, rune({ allow: ['fs.read:**'], deny: ['fs.read:secrets/**'] }))
    writeLocal({ runes: { r: { run: { permissions: { allow: ['shell.run:git *'] } } } } })
    expect(loadConfig(dir).runes.r.run.permissions).toEqual({ allow: ['shell.run:git *'], deny: ['fs.read:secrets/**'] })
  })

  it('applies + and - to grants and vars of a project rune', () => {
    writeProject(dir, rune({ allow: ['fs.read:a', 'fs.read:b'] }, { 'x.enable': ['logs', 'sql'] }))
    writeLocal({ runes: { r: {
      run: { permissions: { 'allow+': ['fs.read:c'], 'allow-': ['fs.read:a'] } },
      vars: { 'x.enable+': ['server.start'], 'x.enable-': ['/^sql$/'] },
    } } })
    const { run, vars } = loadConfig(dir).runes.r
    expect(run.permissions).toEqual({ allow: ['fs.read:b', 'fs.read:c'] })
    expect(vars).toEqual({ 'x.enable': ['logs', 'server.start'] })
  })

  it('resolves + in the file that declares the rune', () => {
    writeProject(dir, rune({ 'allow+': ['fs.read:a'] }, { 'l+': ['x'] }))
    const { run, vars } = loadConfig(dir).runes.r
    expect(run.permissions).toEqual({ allow: ['fs.read:a'] })
    expect(vars).toEqual({ l: ['x'] })
  })

  it('leaves a plugin rune pending, for the plugin defaults to be applied beneath', () => {
    writeProject(dir, { runes: { 'mp@p:r': { run: { permissions: { 'allow+': ['fs.read:a'] } }, vars: { 'l+': ['x'] } } } })
    writeLocal({ runes: { 'mp@p:r': { vars: { 'l-': ['y'] } } } })
    const entry = loadConfig(dir).runes['mp@p:r']
    expect(entry.run.permissions).toEqual({ 'allow+': ['fs.read:a'] })
    expect(entry.vars).toEqual({ 'l+': ['x'], 'l-': ['y'] })
  })

  it('refuses an ambiguous or broken operator, naming the file and the rune', () => {
    writeProject(dir, rune({ allow: ['a'], 'allow+': ['b'] }))
    expect(() => loadConfig(dir)).toThrow(/config\.json: runes\["r"\]\.run\.permissions has both "allow" and "allow\+"/)
    writeProject(dir, rune({ allow: [] }, { 'l-': ['/(/'] }))
    expect(() => loadConfig(dir)).toThrow(/config\.json: runes\["r"\]\.vars/)
  })
})

describe('loadConfig — the project name', () => {
  it('accepts the top-level name that labels the project', async () => {
    writeProject(dir, { name: 'my-app', runes: {} })
    expect(loadConfig(dir).name).toBe('my-app')
    expect((await ensureProjectIdentity(dir)).alias).toBe('my-app')
  })

  it('still refuses a top-level key nothing reads', () => {
    writeProject(dir, { nmae: 'my-app', runes: {} })
    expect(() => loadConfig(dir)).toThrow(/unknown key "nmae".*"name"/)
  })
})

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { getHandler, setHandler, unsetHandler, listHandler } from '../../../src/core/commands/config.js'
import { modifyPermissionsHandler } from '../../../src/core/commands/permissions.js'
import { computeEffectivePermissions } from '../../../src/rune/permissions/permissions.js'
import { scopedPermissions } from '../../../src/core/rune-entry.js'

describe('crunes config command handlers', () => {
  let tmpDir
  let stdout
  let origStore

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'crunes-cfg-cmd-'))
    await fs.mkdir(path.join(tmpDir, '.crunes'), { recursive: true })
    await fs.writeFile(
      path.join(tmpDir, '.crunes', 'config.json'),
      JSON.stringify({ runes: { m: { run: 'm.rune.js', vars: { depth: 1 } } } }, null, 2)
    )
    origStore = process.env.CRUNES_STORE
    process.env.CRUNES_STORE = path.join(tmpDir, 'store')
    stdout = ''
    vi.spyOn(process.stdout, 'write').mockImplementation(s => { stdout += s; return true })
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  afterEach(async () => {
    if (origStore === undefined) delete process.env.CRUNES_STORE
    else process.env.CRUNES_STORE = origStore
    vi.restoreAllMocks()
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  it('get reads a dotted path and --show-origin reports layer + file', async () => {
    await getHandler({ path: 'runes.m.vars.depth', showOrigin: true, configRoot: tmpDir })
    expect(stdout).toContain('1')
    expect(stdout).toContain('origin: project')
  })

  it('set writes JSON values atomically and validates', async () => {
    await setHandler({ path: 'runes.m.vars.depth', value: '3', configRoot: tmpDir })
    const saved = JSON.parse(await fs.readFile(path.join(tmpDir, '.crunes', 'config.json'), 'utf8'))
    expect(saved.runes.m.vars.depth).toBe(3)
  })

  it('set rejects unknown keys with did-you-mean', async () => {
    await expect(setHandler({ path: 'runes.m.varsx', value: '1', configRoot: tmpDir }))
      .rejects.toThrow('Did you mean "vars"')
  })

  it('unset removes a key from the layer', async () => {
    await unsetHandler({ path: 'runes.m.vars.depth', configRoot: tmpDir })
    const saved = JSON.parse(await fs.readFile(path.join(tmpDir, '.crunes', 'config.json'), 'utf8'))
    expect(saved.runes.m.vars.depth).toBeUndefined()
  })

  it('allow appends without replacing existing grants and supports --repl', async () => {
    await setHandler({ path: 'runes.m.repl', value: 'm.rune.js', configRoot: tmpDir })
    await modifyPermissionsHandler({ rune: 'm', grants: ['fs.read:*'], kind: 'allow', configRoot: tmpDir })
    await modifyPermissionsHandler({ rune: 'm', grants: ['shell.run:git'], kind: 'allow', configRoot: tmpDir })
    await modifyPermissionsHandler({ rune: 'm', grants: ['fs.read:a'], kind: 'allow', repl: true, configRoot: tmpDir })

    const saved = JSON.parse(await fs.readFile(path.join(tmpDir, '.crunes', 'config.json'), 'utf8'))
    expect(saved.runes.m.run.permissions).toEqual({ 'allow+': ['fs.read:*', 'shell.run:git'] })
    expect(saved.runes.m.repl.permissions).toEqual({ 'allow+': ['fs.read:a'] })
  })

  it('allow and deny append to a plain list the file already has', async () => {
    const file = path.join(tmpDir, '.crunes', 'config.json')
    await fs.writeFile(file, JSON.stringify({ runes: { m: { run: { command: 'm.rune.js', permissions: { allow: ['fs.read:a'], deny: ['fs.read:b'] } } } } }))
    await modifyPermissionsHandler({ rune: 'm', grants: ['fs.read:c'], kind: 'allow', configRoot: tmpDir })
    await modifyPermissionsHandler({ rune: 'm', grants: ['fs.read:d'], kind: 'deny', configRoot: tmpDir })
    const saved = JSON.parse(await fs.readFile(file, 'utf8'))
    expect(saved.runes.m.run.permissions).toEqual({ allow: ['fs.read:a', 'fs.read:c'], deny: ['fs.read:b', 'fs.read:d'] })
  })

  it('allowing one rule on a plugin rune keeps the grants the plugin ships', async () => {
    await modifyPermissionsHandler({ rune: 'mp@p:r', grants: ['fs.read:x/**'], kind: 'allow', configRoot: tmpDir })
    const saved = JSON.parse(await fs.readFile(path.join(tmpDir, '.crunes', 'config.json'), 'utf8'))
    const effective = computeEffectivePermissions({ run: { allow: ['shell.run:node *'] } }, scopedPermissions(saved.runes['mp@p:r']), 'run')
    expect(effective.allow).toEqual(['shell.run:node *', 'fs.read:./x/**'])
  })

  it('get, set and unset treat a var name with dots as one name', async () => {
    const read = async () => JSON.parse(await fs.readFile(path.join(tmpDir, '.crunes', 'config.json'), 'utf8')).runes.m.vars
    await setHandler({ path: 'runes.m.vars.qdev.enable', value: '["logs"]', configRoot: tmpDir })
    expect(await read()).toEqual({ depth: 1, 'qdev.enable': ['logs'] })
    await setHandler({ path: 'runes.m.vars.qdev.enable', value: '["health"]', configRoot: tmpDir })
    expect((await read())['qdev.enable']).toEqual(['health'])
    await getHandler({ path: 'runes.m.vars.qdev.enable', configRoot: tmpDir })
    expect(stdout).toContain('health')
    await unsetHandler({ path: 'runes.m.vars.qdev.enable', configRoot: tmpDir })
    expect(await read()).toEqual({ depth: 1 })
  })

  it('set still reaches a field of an object var', async () => {
    await setHandler({ path: 'runes.m.vars.image', value: '{"w":1}', configRoot: tmpDir })
    await setHandler({ path: 'runes.m.vars.image.h', value: '2', configRoot: tmpDir })
    const saved = JSON.parse(await fs.readFile(path.join(tmpDir, '.crunes', 'config.json'), 'utf8'))
    expect(saved.runes.m.vars.image).toEqual({ w: 1, h: 2 })
  })

  it('list --format json --show-origin outputs merged config and layer paths', async () => {
    await listHandler({ showOrigin: true, format: 'json', configRoot: tmpDir })
    const doc = JSON.parse(stdout)
    expect(doc.config.runes.m.vars.depth).toBe(1)
    expect(doc.layers[0].layer).toBe('project')
  })
})

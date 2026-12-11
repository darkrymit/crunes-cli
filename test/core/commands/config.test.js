import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { getHandler, setHandler, unsetHandler, listHandler, grantHandler } from '../../../src/core/commands/config.js'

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
    await grantHandler({ rune: 'm', grant: 'fs.read:*', kind: 'allow', configRoot: tmpDir })
    await grantHandler({ rune: 'm', grant: 'shell.run:git', kind: 'allow', configRoot: tmpDir })
    await grantHandler({ rune: 'm', grant: 'fs.read:a', kind: 'allow', repl: true, configRoot: tmpDir })

    const saved = JSON.parse(await fs.readFile(path.join(tmpDir, '.crunes', 'config.json'), 'utf8'))
    expect(saved.runes.m.run.permissions.allow).toEqual(['fs.read:*', 'shell.run:git'])
    expect(saved.runes.m.repl.permissions.allow).toEqual(['fs.read:a'])
  })

  it('list --format json --show-origin outputs merged config and layer paths', async () => {
    await listHandler({ showOrigin: true, format: 'json', configRoot: tmpDir })
    const doc = JSON.parse(stdout)
    expect(doc.config.runes.m.vars.depth).toBe(1)
    expect(doc.layers[0].layer).toBe('project')
  })
})

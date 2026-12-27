import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import { join } from 'node:path'
import { modifyPermissionsHandler, showPermissionsHandler } from '../../../src/core/commands/permissions.js'
import { setHandler, unsetHandler } from '../../../src/core/commands/config.js'

describe('permissions commands', () => {
  let root, project, store, prevStore, prevLock

  beforeEach(() => {
    root = mkdtempSync(join(os.tmpdir(), 'crunes-perms-cmd-'))
    project = join(root, 'project')
    store = join(root, 'store')
    mkdirSync(join(project, '.crunes'), { recursive: true })
    mkdirSync(store, { recursive: true })
    prevStore = process.env.CRUNES_STORE
    prevLock = process.env.CRUNES_LOCK_PERMISSIONS
    process.env.CRUNES_STORE = store
    delete process.env.CRUNES_LOCK_PERMISSIONS
    writeFileSync(join(project, '.crunes', 'config.json'), JSON.stringify({
      format: '1',
      runes: {
        notes: { run: { command: 'notes.rune.js', permissions: { allow: ['fs.read:docs/**'], deny: [] } } },
        script: { run: 'tool.py' },
      },
    }, null, 2))
  })

  afterEach(() => {
    vi.restoreAllMocks()
    if (prevStore === undefined) delete process.env.CRUNES_STORE
    else process.env.CRUNES_STORE = prevStore
    if (prevLock === undefined) delete process.env.CRUNES_LOCK_PERMISSIONS
    else process.env.CRUNES_LOCK_PERMISSIONS = prevLock
    rmSync(root, { recursive: true, force: true })
  })

  const readProj = () => JSON.parse(readFileSync(join(project, '.crunes', 'config.json'), 'utf8'))

  it('adds and removes multiple grants on allow and deny, matching normalized paths', async () => {
    await modifyPermissionsHandler({
      rune: 'notes',
      grants: ['fs.read:src/**', 'fs.glob:src::**/*.md'],
      kind: 'allow',
      configRoot: project,
    })
    expect(readProj().runes.notes.run.permissions.allow).toEqual([
      'fs.read:docs/**',
      'fs.read:src/**',
      'fs.glob:src::**/*.md',
    ])

    // Remove using normalized ./docs/** form even though config stores docs/**
    await modifyPermissionsHandler({
      rune: 'notes',
      grants: ['fs.read:./docs/**', 'fs.read:src/**'],
      kind: 'allow',
      remove: true,
      configRoot: project,
    })
    expect(readProj().runes.notes.run.permissions.allow).toEqual(['fs.glob:src::**/*.md'])

    await modifyPermissionsHandler({ rune: 'notes', grants: ['fs.write:.env*'], kind: 'deny', configRoot: project })
    expect(readProj().runes.notes.run.permissions.deny).toEqual(['fs.write:.env*'])

    await modifyPermissionsHandler({ rune: 'notes', grants: ['fs.write:.env*'], kind: 'deny', remove: true, configRoot: project })
    expect(readProj().runes.notes.run.permissions.deny).toEqual([])
  })

  const expectFail = async (fn, pattern) => {
    let errOut = ''
    const errSpy = vi.spyOn(console, 'error').mockImplementation((...args) => { errOut += args.join(' ') + '\n' })
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation(code => { throw new Error(`EXIT:${code}`) })
    try {
      await expect(fn()).rejects.toThrow('EXIT:1')
      expect(errOut).toMatch(pattern)
    } finally {
      errSpy.mockRestore()
      exitSpy.mockRestore()
    }
  }

  it('fails cleanly when --remove targets a grant not in that layer', async () => {
    await expectFail(() => modifyPermissionsHandler({
      rune: 'notes',
      grants: ['fs.read:missing/**'],
      kind: 'allow',
      remove: true,
      configRoot: project,
    }), /Not found in notes\.run allow/)
    expect(readProj().runes.notes.run.permissions.allow).toEqual(['fs.read:docs/**'])
  })

  it('shows effective permissions in text and json, marking native runes', async () => {
    const chunks = []
    vi.spyOn(process.stdout, 'write').mockImplementation(s => { chunks.push(String(s)); return true })

    await showPermissionsHandler({ format: 'json', configRoot: project })
    const all = JSON.parse(chunks.join(''))
    expect(all).toEqual([
      { key: 'notes', lifecycle: 'run', native: false, allow: ['fs.read:./docs/**'], deny: [] },
      { key: 'script', lifecycle: 'run', native: true, allow: [], deny: [] },
    ])

    chunks.length = 0
    await showPermissionsHandler({ rune: 'notes', format: 'text', configRoot: project })
    expect(chunks.join('')).toContain('notes (run)\n  allow: fs.read:./docs/**')
  })

  it('blocks permissions allow/deny and config set/unset on permissions when locked by global setting or env', async () => {
    writeFileSync(join(store, 'config.json'), JSON.stringify({ settings: { lockPermissions: true } }))

    await expectFail(() => modifyPermissionsHandler({
      rune: 'notes', grants: ['fs.read:**'], kind: 'allow', configRoot: project,
    }), /Permissions are locked/)

    await expectFail(() => modifyPermissionsHandler({
      rune: 'notes', grants: ['fs.read:docs/**'], kind: 'allow', remove: true, configRoot: project,
    }), /Permissions are locked/)

    await expectFail(() => setHandler({
      path: 'runes.notes.run.permissions.allow', value: '["*"]', configRoot: project,
    }), /Permissions are locked/)

    await expectFail(() => setHandler({
      path: 'settings.lockPermissions', value: 'false', layer: 'global', configRoot: project,
    }), /Permissions are locked/)

    await expectFail(() => unsetHandler({
      path: 'settings.lockPermissions', layer: 'global', configRoot: project,
    }), /Permissions are locked/)

    // Non-permission config edits still succeed while locked
    await setHandler({ path: 'name', value: '"My Project"', configRoot: project })
    expect(readProj().name).toBe('My Project')

    // Env var also locks even when global config does not
    writeFileSync(join(store, 'config.json'), JSON.stringify({ settings: { lockPermissions: false } }))
    process.env.CRUNES_LOCK_PERMISSIONS = '1'
    await expectFail(() => modifyPermissionsHandler({
      rune: 'notes', grants: ['fs.read:**'], kind: 'allow', configRoot: project,
    }), /CRUNES_LOCK_PERMISSIONS=1/)
  })
})

import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

const asked = vi.hoisted(() => ({ screens: [], answer: true }))
vi.mock('@clack/prompts', async original => ({
  ...await original(),
  note: text => { asked.screens.push(text) },
  confirm: async ({ message }) => { asked.screens.push(message); return asked.answer },
}))

const root = mkdtempSync(join(tmpdir(), 'crunes-kinds-'))
let dir, market, project, n = 0
const write = (file, body) => { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body)) }
const registry = () => JSON.parse(readFileSync(join(process.env.CRUNES_STORE, 'packages.json'), 'utf8'))
const config = () => JSON.parse(readFileSync(join(project, '.crunes', 'config.json'), 'utf8'))

let install, resolve, loadRegistry, trustOf, loadManifest, terminal
beforeAll(async () => {
  ;({ installPackage: install } = await import('../../src/package/install.js'))
  ;({ resolveFromMarketplace: resolve } = await import('../../src/marketplace/marketplace.js'))
  ;({ loadRegistry } = await import('../../src/package/registry.js'))
  ;({ trustOf } = await import('../../src/package/trust.js'))
  ;({ loadManifest } = await import('../../src/package/manifest.js'))
  terminal = process.stdout.isTTY
})
beforeEach(() => {
  dir = join(root, String(n++)); market = join(dir, 'market'); project = join(dir, 'project')
  process.env.CRUNES_STORE = join(dir, 'store')
  asked.screens = []; asked.answer = true
  process.stdout.isTTY = true
  write(join(project, '.crunes', 'config.json'), {})
  write(join(process.env.CRUNES_STORE, 'marketplaces.json'), { format: '1', marketplaces: { mkt: { source: market } } })
  write(join(market, '.crunes-package', 'marketplace.json'), {
    format: '1', name: 'mkt',
    plugins: [{ name: 'tool', version: '1.0.0', source: './tool' }],
    libraries: [{ name: 'notes', version: '2.0.0', source: './notes', description: 'Notebooks' }, { name: 'plain', version: '1.0.0', source: './plain' }, { name: 'fs', version: '1.0.0', source: './plain' }],
  })
  write(join(market, 'tool', '.crunes-package', 'manifest.json'), { format: '1', kind: 'plugin', libraries: ['notes'], runes: { tool: { run: { command: 'src/index.rune.js', permissions: { allow: ['notes.open:*'] } } } } })
  write(join(market, 'tool', 'src', 'index.rune.js'), 'export const run = () => "x"')
  write(join(market, 'notes', '.crunes-package', 'manifest.json'), { format: '1', kind: 'library', main: 'src/index.js', native: 'native/index.js' })
  write(join(market, 'notes', 'src', 'index.js'), 'export const notes = 1')
  write(join(market, 'notes', 'native', 'index.js'), 'export default () => ({})')
  write(join(market, 'plain', '.crunes-package', 'manifest.json'), { format: '1', kind: 'library', main: 'index.js' })
  write(join(market, 'plain', 'index.js'), 'export const one = 1')
})
afterEach(() => { process.stdout.isTTY = terminal })
afterAll(() => { rmSync(root, { recursive: true, force: true }) })

const add = async (kind, name, options) => {
  const { resolvedSource, ...offered } = await resolve('mkt', name, kind)
  return install(resolvedSource, project, offered, options)
}
const trustOfNotes = async () => {
  const entry = (await loadRegistry()).libraries['mkt@notes']
  return trustOf(entry, await loadManifest(entry.path, 'library')).state
}

describe('installing a library', () => {
  it('asks once, shows its native code, and trusts it with the answer', async () => {
    const result = await add('library', 'notes')
    expect(result).toMatchObject({ installed: true, name: 'mkt@notes', needsTrust: false })
    expect(asked.screens).toHaveLength(2)
    expect(asked.screens[0]).toContain('│ export default () => ({})')
    expect(asked.screens[1]).toContain('trust the code to run with your full access')
    expect(await trustOfNotes()).toBe('trusted')
    expect(registry().libraries['mkt@notes']).toMatchObject({ version: '2.0.0', description: 'Notebooks' })
    expect(config()).toEqual({ libraries: { 'mkt@notes': true } })
  })

  it('writes nothing when the answer is no', async () => {
    asked.answer = false
    expect(await add('library', 'notes')).toEqual({ installed: false, name: 'mkt@notes' })
    expect((await loadRegistry()).libraries).toEqual({})
    expect(config()).toEqual({})
  })

  it.each([['-y', { yes: true }, true], ['no terminal', {}, false]])('does not trust native code by itself, with %s', async (_, options, tty) => {
    process.stdout.isTTY = tty
    expect(await add('library', 'notes', options)).toMatchObject({ installed: true, needsTrust: true })
    expect(asked.screens).toEqual([])
    expect(await trustOfNotes()).toBe('untrusted')
  })

  it('asks nothing for one that stays in the sandbox', async () => {
    expect(await add('library', 'plain')).toMatchObject({ installed: true, needsTrust: false })
    expect(asked.screens).toEqual([])
  })

  it('refuses a name whose permissions would read like those of crunes', async () => {
    await expect(add('library', 'fs')).rejects.toThrow('A library cannot be called "fs"')
  })

  it('refuses a package of the other kind', async () => {
    write(join(market, 'plain', '.crunes-package', 'manifest.json'), { format: '1', kind: 'plugin', runes: {} })
    await expect(add('library', 'plain')).rejects.toThrow('this is a plugin, not a library')
    await expect(resolve('mkt', 'notes', 'plugin')).rejects.toThrow('No plugin "notes" in marketplace')
  })
})

describe('updating', () => {
  it('asks nothing when the native code is the same', async () => {
    await add('library', 'notes')
    asked.screens = []
    expect(await add('library', 'notes')).toMatchObject({ needsTrust: false })
    expect(asked.screens).toEqual([])
  })

  it('asks about native code that changed, and keeps the old trust when declined', async () => {
    await add('library', 'notes')
    asked.screens = []; asked.answer = false
    write(join(market, 'notes', 'native', 'index.js'), 'export default () => ({ changed: 1 })')
    expect(await add('library', 'notes')).toMatchObject({ installed: false })
    expect(asked.screens[0]).toContain('has changed')
    expect(await trustOfNotes()).toBe('changed')
    asked.answer = true
    expect(await add('library', 'notes')).toMatchObject({ installed: true, needsTrust: false })
    expect(await trustOfNotes()).toBe('trusted')
  })
})

describe('a plugin that needs a library', () => {
  it('brings it along, without turning it on for the runes of the project', async () => {
    const result = await add('plugin', 'tool')
    expect(result.libraries).toMatchObject([{ installed: true, name: 'mkt@notes', needsTrust: false }])
    expect(config()).toEqual({ plugins: { 'mkt@tool': true } })
  })

  it('is installed all the same when the library cannot be, and says so', async () => {
    write(join(market, '.crunes-package', 'marketplace.json'), { format: '1', name: 'mkt', plugins: [{ name: 'tool', version: '1.0.0', source: './tool' }] })
    const result = await add('plugin', 'tool')
    expect(result).toMatchObject({ installed: true, libraries: [{ installed: false, name: 'mkt@notes', error: expect.stringContaining('No library "notes"') }] })
  })

  it('leaves one alone that is there already', async () => {
    await add('library', 'notes')
    expect((await add('plugin', 'tool')).libraries).toEqual([])
  })
})

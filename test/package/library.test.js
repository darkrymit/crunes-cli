import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

// A store with a library that has a native half, and projects that turn it on or do not.
const root = mkdtempSync(join(tmpdir(), 'crunes-library-'))
const store = join(root, 'store')
const libraryDir = join(root, 'notes')
const project = join(root, 'project')
const without = join(root, 'without')
const log = join(root, 'log.txt')
const write = (file, body) => {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body))
}

const NATIVE = `
import { appendFileSync } from 'node:fs'
import { EventEmitter } from 'node:events'
const log = line => appendFileSync(process.env.NOTES_LOG, line + '\\n')
log('loaded')
export default $ => ({
  open: {
    permission: title => 'notes.open:' + title,
    run: async title => {
      if (title === 'slow') await new Promise(resolve => setTimeout(resolve, 100))
      log('open ' + title)
      const lines = []
      return $.handle({
        add: async line => {
          if (line === 'BROKEN') throw Object.assign(new Error('cannot write'), { name: 'DatabaseError', code: 'E_NOTE' })
          if (line === 'COMMIT' || line === 'ROLLBACK') log(line)
          lines.push(line)
        },
        rows: async () => lines.map(line => ({ line, at: new Date(0), bytes: Buffer.from('ab'), size: 1n, none: null })),
        socket: async () => ({ inner: new EventEmitter() }),
        stream: async () => ({ count: 3, rows: new ReadableStream({
          start(c) { for (let i = 0; i < 3; i++) c.enqueue({ i }); c.close() },
        }) }),
        endless: async () => new ReadableStream({ pull(c) { c.enqueue(1) }, cancel() { log('cancelled') } }),
        close: async () => { log('close ' + title) },
      })
    },
  },
  save: {
    permission: 'notes.save:all',
    run: async (name, body) => { let text = ''; for await (const piece of body) text += piece; return name + '=' + text },
  },
  liar: { permission: () => 'fs.read:./x', run: async () => 'never' },
})
`
const MAIN = `
import native from '@native'
import { md } from '@utils'
import { withTransaction } from './transaction.js'
import small from 'small'
export const notes = {
  async open(title) { return withTransaction(await native.open(title)) },
  save: (name, body) => native.save(name, body),
  liar: () => native.liar(),
  missing: () => native.constructor(),
  where: () => [typeof process, typeof require, typeof Buffer, md.bold('x'), small].join(),
}
export const VERSION = 7
`
const TRANSACTION = `
export const withTransaction = note => Object.assign(note, { async transaction(fn) {
  try { const result = await fn(note); await note.add('COMMIT'); return result }
  catch (err) { await note.add('ROLLBACK'); throw err }
} })
`
const MANIFEST = { format: '1', kind: 'library', main: 'src/index.js', native: 'native/index.js', types: 'index.d.ts', dependencies: { small: '1.0.0' } }
const entryOf = (path, more) => ({ version: '1.0.0', path, cacheDir: path, local: true, consentedPermissions: {}, ...more })
const register = (libraries, plugins = {}) => write(join(store, 'packages.json'), { format: '1', plugins, libraries })
const logged = () => { try { return readFileSync(log, 'utf8').trim().split('\n').filter(line => line !== 'loaded') } catch { return [] } }

let runRune, loadConfig, recordTrust, loadManifest
const trust = async (key = 'mkt@notes', dir = libraryDir) => recordTrust('library', key, await loadManifest(dir, 'library'))

/** Run a rune of the project whose body is `body`. */
async function rune(body, { imports = `import { notes } from '@lib/notes'`, allow = ['notes.open:*', 'notes.save:all'], dir = project } = {}) {
  write(join(dir, '.crunes', 'runes', 'r.rune.js'), `${imports}\nexport async function run() { ${body} }\n`)
  const config = loadConfig(dir)
  config.runes = { r: { run: { command: '.crunes/runes/r.rune.js', permissions: { allow } } } }
  const [section] = await runRune(dir, config, 'r', [])
  return section?.data.content
}

beforeAll(async () => {
  process.env.CRUNES_STORE = store
  process.env.NOTES_LOG = log
  write(join(project, '.crunes', 'config.json'), { libraries: { 'mkt@notes': true } })
  write(join(without, '.crunes', 'config.json'), {})
  ;({ runRune } = await import('../../src/rune/resolver.js'))
  ;({ loadConfig } = await import('../../src/core/config.js'))
  ;({ recordTrust } = await import('../../src/package/trust.js'))
  ;({ loadManifest } = await import('../../src/package/manifest.js'))
})
beforeEach(async () => {
  process.env.CRUNES_STORE = store
  rmSync(log, { force: true })
  rmSync(join(store, 'marketplaces.json'), { force: true })
  write(join(libraryDir, '.crunes-package', 'manifest.json'), MANIFEST)
  write(join(libraryDir, 'index.d.ts'), '/** Notebooks */\nexport const notes: { open(title: string): Promise<Note> }\n')
  write(join(libraryDir, 'src', 'index.js'), MAIN)
  write(join(libraryDir, 'src', 'transaction.js'), TRANSACTION)
  write(join(libraryDir, 'native', 'index.js'), NATIVE)
  write(join(libraryDir, 'node_modules', 'small', 'package.json'), { name: 'small', main: 'index.js', type: 'module' })
  write(join(libraryDir, 'node_modules', 'small', 'index.js'), `export default 'small'`)
  register({ 'mkt@notes': entryOf(libraryDir) })
  await trust()
})
afterEach(() => { vi.restoreAllMocks() })
afterAll(() => { rmSync(root, { recursive: true, force: true }) })

describe('a rune that imports a library', () => {
  it('gets what the library exports; its files, packages and @utils are its own', async () => {
    expect(await rune('return notes.where() + VERSION', { imports: `import { notes, VERSION } from '@lib/notes'` })).toBe('undefined,undefined,undefined,**x**,small7')
  })

  it('gets plain data back, with dates and bytes', async () => {
    expect(await rune(`
      const note = await notes.open('a'); await note.add('hello')
      const [row] = await note.rows(); await note.close()
      return [row.line, row.at instanceof Date, row.bytes instanceof Uint8Array, row.bytes.buffer.byteLength, row.size === 1n, row.none].join()
    `)).toBe('hello,true,true,2,true,')
  })

  it('shares one copy of it between its files', async () => {
    write(join(project, '.crunes', 'runes', 'helper.js'), `import * as all from '@lib/notes'\nexport const same = other => other === all.notes\n`)
    expect(await rune('return String(same(notes))', { imports: `import { notes } from '@lib/notes'\nimport { same } from './helper.js'`, allow: ['fs.read:**'] })).toBe('true')
  })

  it('may run its own code in the middle, as in a transaction', async () => {
    expect(await rune(`
      const note = await notes.open('a')
      try { await note.transaction(async n => { await n.add('x'); throw new Error('changed my mind') }) } catch (err) { return err.message }
    `)).toBe('changed my mind')
    expect(logged()).toEqual(['open a', 'ROLLBACK', 'close a'])
  })

  it('gets the name, message and code of an error', async () => {
    expect(await rune(`const note = await notes.open('a'); try { await note.add('BROKEN') } catch (err) { return [err instanceof Error, err.name, err.message, err.code].join() }`))
      .toBe('true,DatabaseError,cannot write,E_NOTE')
  })

  it('works with a library that has no native half, and needs no trust for it', async () => {
    const plain = join(root, 'plain')
    write(join(plain, '.crunes-package', 'manifest.json'), { format: '1', kind: 'library', main: 'index.js' })
    write(join(plain, 'index.js'), 'export const twice = n => n * 2')
    register({ 'mkt@notes': entryOf(plain) })
    expect(await rune('return String(twice(21))', { imports: `import { twice } from '@lib/notes'` })).toBe('42')
  })
})

describe('what stays inside a library', () => {
  it('cannot be imported by the rune: neither its native half nor its packages', async () => {
    await expect(rune('return "x"', { imports: `import native from '@native'`, allow: ['*'] })).rejects.toThrow(`'@native' is not available`)
    await expect(rune('return "x"', { imports: `import { notes } from '@lib/notes'\nimport small from 'small'`, allow: ['*'] })).rejects.toThrow('small')
  })

  it('cannot import a file outside its folder', async () => {
    write(join(libraryDir, 'src', 'index.js'), `import '../../project/.crunes/runes/r.rune.js'\nexport const notes = 1`)
    await expect(rune('return "x"')).rejects.toThrow('escapes plugin root')
  })
})

describe('permissions of a library', () => {
  it('refuses what the rune was not allowed, before the function runs', async () => {
    await expect(rune(`await notes.open('secret')`, { allow: ['notes.open:a'] })).rejects.toThrow(`'notes.open:secret' is not permitted.`)
    expect(logged()).toEqual([])
  })

  it('takes a deny over an allow', async () => {
    const { makePermissionChecker } = await import('../../src/rune/permissions/permissions.js')
    const check = makePermissionChecker({ allow: ['notes.open:*'], deny: ['notes.open:secret'] }, { dir: project })
    check('notes.open', 'a')
    expect(() => check('notes.open', 'secret')).toThrow('is not permitted')
    expect(() => check('notes.save', 'a')).toThrow('is not permitted')
  })

  it('prints the command that allows it', async () => {
    const { denialFields } = await import('../../src/rune/commands/denial-hint.js')
    expect(denialFields(`'my-notes.openAll:x' is not permitted.`, { key: 'r' }).hint).toBe(`crunes permissions allow r 'my-notes.openAll:x'`)
  })

  it('refuses a library that asks for a permission of another name', async () => {
    await expect(rune('await notes.liar()', { allow: ['*'] })).rejects.toThrow('must name a permission that starts with "notes."')
  })

  it('does not reach past the functions of the native half', async () => {
    await expect(rune('await notes.missing()', { allow: ['*'] })).rejects.toThrow('has no function "constructor"')
    expect(await rune(`
      const note = await notes.open('a')
      const tries = []
      for (const args of [['mkt@notes', 0, 'toString'], ['mkt@notes', 1, 'constructor'], ['mkt@notes', 1, '__proto__'], ['mkt@other', 0, 'open']]) {
        const answer = await $__utils_native.apply(undefined, [...args, [], []], { arguments: { copy: true }, result: { promise: true, copy: true } })
        tries.push(Boolean(answer.error))
      }
      return tries.join()
    `)).toBe('true,true,true,true')
  })
})

describe('what may cross', () => {
  it('refuses a Node object, naming it', async () => {
    await expect(rune(`const note = await notes.open('a'); await note.socket()`)).rejects.toThrow('"mkt@notes" returned an EventEmitter, which a rune cannot receive')
  })

  it('refuses a function', async () => {
    await expect(rune(`const note = await notes.open('a'); await note.add(() => 1)`)).rejects.toThrow('"mkt@notes" was given a Function')
  })

  it('carries a stream out, also inside an object', async () => {
    expect(await rune(`
      const note = await notes.open('a'); const { count, rows } = await note.stream(); const seen = []
      for await (const row of rows) seen.push(row.i)
      return count + ':' + seen.join()
    `)).toBe('3:0,1,2')
  })

  it('stops a stream the rune stops reading', async () => {
    await rune(`const note = await notes.open('a'); for await (const n of await note.endless()) break; await new Promise(r => setTimeout(r, 20))`)
    expect(logged()).toContain('cancelled')
  })

  it('carries a stream in', async () => {
    expect(await rune(`return notes.save('x', new ReadableStream({ start(c) { c.enqueue('one '); c.enqueue('two'); c.close() } }))`)).toBe('x=one two')
  })
})

describe('what a rune left open', () => {
  it('is closed when it returns, the newest first', async () => {
    await rune(`await notes.open('a'); await notes.open('b'); const c = await notes.open('c'); await c.close(); await c.close()`)
    expect(logged().filter(line => line.startsWith('close'))).toEqual(['close c', 'close b', 'close a'])
  })

  it('is closed when it fails', async () => {
    await expect(rune(`await notes.open('a'); throw new Error('oops')`)).rejects.toThrow('oops')
    expect(logged()).toContain('close a')
  })

  it('is closed when it opens only after the rune ended', async () => {
    await rune(`notes.open('slow'); await new Promise(r => setTimeout(r, 50))`)
    await vi.waitFor(() => expect(logged()).toContain('close slow'))
  })
})

describe('trust in a library', () => {
  it('is needed before a rune that uses it starts', async () => {
    register({ 'mkt@notes': entryOf(libraryDir) })
    await expect(rune(`return 'ran'`)).rejects.toThrow('The library "mkt@notes" runs outside the sandbox, with your full access, and is not trusted yet.\nReview it and trust it with: crunes library trust mkt@notes')
  })

  it('ends when its native half changes, not when the rest does', async () => {
    write(join(libraryDir, 'src', 'transaction.js'), TRANSACTION + '\n// changed\n')
    expect(await rune(`return 'ran'`)).toBe('ran')
    write(join(libraryDir, 'native', 'index.js'), NATIVE + '\n// changed\n')
    await expect(rune(`return 'ran'`)).rejects.toThrow('has code that changed since you trusted it: native/index.js.')
  })

  it('is not needed to read the options of a rune, unless args() calls it', async () => {
    register({ 'mkt@notes': entryOf(libraryDir) })
    const { getArgsSchema } = await import('../../src/rune/isolation/runner.js')
    const file = name => join(project, '.crunes', 'runes', name)
    write(file('schema.rune.js'), `import { notes } from '@lib/notes'\nexport const args = b => b.option('--x', 'an option')\nexport async function run() {}\n`)
    expect(JSON.stringify(await getArgsSchema(file('schema.rune.js'), { allow: [], deny: [] }, project))).toContain('an option')
    write(file('calls.rune.js'), `import { notes } from '@lib/notes'\nexport const args = async b => { let said = 'opened'; try { await notes.open('a') } catch (err) { said = err.message } return b.option('--x', said) }\nexport async function run() {}\n`)
    expect(JSON.stringify(await getArgsSchema(file('calls.rune.js'), { allow: ['*'], deny: [] }, project))).toContain('is not trusted yet')
    expect(logged()).toEqual([])
  })
})

describe('which library is meant', () => {
  it('says how to turn it on', async () => {
    await expect(rune(`return 'ran'`, { dir: without })).rejects.toThrow('The library "mkt@notes" is not turned on here. Turn it on with: crunes library enable mkt@notes')
  })

  it('says how to install it when a marketplace has it, and when none has', async () => {
    register({})
    await expect(rune(`return 'ran'`)).rejects.toThrow('The library "notes" is not installed. No marketplace you added offers it.')
    write(join(root, 'market', '.crunes-package', 'marketplace.json'), { format: '1', name: 'shop', libraries: [{ name: 'notes', version: '1.0.0', source: './notes' }] })
    write(join(store, 'marketplaces.json'), { format: '1', marketplaces: { shop: { source: join(root, 'market') } } })
    await expect(rune(`return 'ran'`)).rejects.toThrow('Install it with: crunes library install shop@notes')
  })

  it('refuses to choose between two', async () => {
    register({ 'mkt@notes': entryOf(libraryDir), 'other@notes': entryOf(libraryDir) })
    write(join(root, 'both', '.crunes', 'config.json'), { libraries: { 'mkt@notes': true, 'other@notes': true } })
    await expect(rune(`return 'ran'`, { dir: join(root, 'both') })).rejects.toThrow('"@lib/notes" may mean mkt@notes or other@notes')
  })
})

describe('a package that names the libraries it needs', () => {
  const pluginDir = join(root, 'plugin')
  const runPlugin = async libraries => {
    write(join(pluginDir, '.crunes-package', 'manifest.json'), { format: '1', kind: 'plugin', libraries, runes: { own: { run: { command: 'own.rune.js', permissions: { allow: ['notes.open:own'] } } } } })
    write(join(pluginDir, 'own.rune.js'), `import { notes } from '@lib/notes'\nexport async function run() { await notes.open('own'); return 'own' }\n`)
    const [section] = await runRune(without, { plugins: { 'mkt@plug': true } }, 'plug:own', [])
    return section.data.content
  }
  beforeEach(async () => {
    register({ 'mkt@notes': entryOf(libraryDir) }, { 'mkt@plug': entryOf(pluginDir) })
    await trust()
  })

  it('may use them where the config does not turn them on', async () => {
    expect(await runPlugin(['notes'])).toBe('own')
    expect(await runPlugin(['mkt@notes'])).toBe('own')
  })

  it('may use no others', async () => {
    await expect(runPlugin([])).rejects.toThrow('"@lib/notes" is not listed under "libraries" in the .crunes-package/manifest.json of this package.')
  })

  it('says how to install one that is missing', async () => {
    await expect(runPlugin(['other@notes'])).rejects.toThrow('The library "other@notes" is not installed. Install it with: crunes library install other@notes')
  })

  it('can be a library itself', async () => {
    const outer = join(root, 'outer')
    write(join(outer, '.crunes-package', 'manifest.json'), { format: '1', kind: 'library', main: 'index.js', libraries: ['notes'] })
    write(join(outer, 'index.js'), `import { notes } from '@lib/notes'\nexport const outer = () => notes.where()`)
    register({ 'mkt@notes': entryOf(libraryDir), 'mkt@outer': entryOf(outer) })
    await trust()
    write(join(root, 'nested', '.crunes', 'config.json'), { libraries: { 'mkt@outer': true } })
    expect(await rune('return outer()', { imports: `import { outer } from '@lib/outer'`, dir: join(root, 'nested') })).toContain('small')
  })
})

describe('crunes docs library', () => {
  const docs = async options => {
    const { handler } = await import('../../src/docs/commands/library.js')
    let out = ''
    vi.spyOn(process.stdout, 'write').mockImplementation(text => { out += text; return true })
    vi.spyOn(console, 'log').mockImplementation(text => { out += text + '\n' })
    await handler({ configRoot: project, ...options })
    vi.restoreAllMocks()
    return out
  }
  beforeEach(() => register({ 'mkt@notes': entryOf(libraryDir, { description: 'Notebooks kept elsewhere' }) }))

  it('lists the libraries, and shows the type file of one', async () => {
    expect(await docs({})).toContain('  @lib/notes  Notebooks kept elsewhere (mkt@notes)\n')
    for (const name of ['notes', '@lib/notes', 'mkt@notes']) expect(await docs({ references: [name] })).toContain('open(title: string): Promise<Note>')
    expect(await docs({ configRoot: without })).toContain('(mkt@notes, not turned on here)')
    expect(await docs({ references: ['notes'], configRoot: without })).toContain('not turned on here: `crunes library enable mkt@notes`')
  })

  it('gives programs the same', async () => {
    expect(JSON.parse(await docs({ format: 'json' }))).toEqual([{ reference: '@lib/notes', name: 'notes', key: 'mkt@notes', enabled: true, description: 'Notebooks kept elsewhere' }])
    const [open] = JSON.parse(await docs({ references: ['notes.open'], format: 'json' }))
    expect(open).toMatchObject({ reference: '@lib/notes#open', name: 'open', kind: 'function', signature: 'notes.open(title: string): Promise<Note>' })
  })
})

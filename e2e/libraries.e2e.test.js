import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PACKAGE_DIR, makeProject, runeEntry, runePath } from './helpers.js'

// A library that keeps notes in memory and writes down what is opened and closed.
let project, logFile
const env = () => ({ NOTES_LOG: logFile })
const logged = () => { try { return readFileSync(logFile, 'utf8').trim().split('\n') } catch { return [] } }
const clearLog = () => writeFileSync(logFile, '')

const writeFiles = (dir, files) => {
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(dir, rel)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content))
  }
}

const NATIVE = `
import { appendFileSync } from 'node:fs'
import { createServer } from 'node:net'
const log = line => appendFileSync(process.env.NOTES_LOG, line + '\\n')
export default $ => ({
  open: {
    permission: title => 'notes.open:' + title,
    run: async title => {
      log('open ' + title)
      // Something that holds Node open until it is closed, as a database connection does.
      const server = createServer().listen(0, '127.0.0.1')
      const lines = []
      return $.handle({
        add: async line => { lines.push(line); return lines.length },
        hang: () => new Promise(() => {}),
        close: async () => { server.close(); log('close ' + title) },
      })
    },
  },
})
`
const LIBRARY = { format: '1', kind: 'library', main: 'index.js', native: 'native/index.js', types: 'index.d.ts' }
const rune = body => `import { notes } from '@lib/notes'\nexport async function run() { ${body} }\n`

beforeAll(() => {
  project = makeProject({
    '.crunes/config.json': {
      libraries: { 'mkt@notes': true },
      runes: {
        good: runeEntry('good', ['notes.open:a']),
        denied: runeEntry('denied', ['notes.open:a']),
        stuck: { run: { ...runeEntry('stuck', ['notes.open:*']).run, timeout: 2 } },
        session: { ...runeEntry('session'), repl: { command: runePath('session'), permissions: { allow: ['notes.open:*'] } } },
      },
    },
    [runePath('good')]: rune(`const note = await notes.open('a'); await note.add('x'); return 'lines: ' + await note.add('y')`),
    [runePath('denied')]: rune(`await notes.open('b')`),
    [runePath('stuck')]: rune(`const note = await notes.open('c'); await note.hang()`),
    [runePath('session')]: `import { notes } from '@lib/notes'
let note
export async function run() { return 'no' }
export async function repl() { note = await notes.open('d') }
export async function inputRepl({ type, text }) { if (type === 'line') console.log('line ' + await note.add(text)) }
`,
  })
  const market = path.join(project.dir, '..', 'market')
  writeFiles(market, {
    '.crunes-package/marketplace.json': { format: '1', name: 'mkt', libraries: [{ name: 'notes', version: '1.0.0', source: './notes', description: 'Notebooks' }] },
    'notes/.crunes-package/manifest.json': LIBRARY,
    'notes/index.js': `import native from '@native'\nexport const notes = { open: title => native.open(title) }`,
    'notes/index.d.ts': 'export const notes: { open(title: string): Promise<Note> }',
    'notes/native/index.js': NATIVE,
  })
  project.run(['marketplace', 'add', market])
  logFile = path.join(project.dir, '..', 'log.txt')
  clearLog()
})
afterAll(() => project.cleanup())

describe('a library', () => {
  it('is installed from a marketplace, and runs once it is trusted', () => {
    const missing = project.run(['run', 'good'])
    expect(missing.stderr, missing.report).toContain('crunes library install mkt@notes')
    const installed = project.run(['-y', 'library', 'install', 'mkt@notes'])
    expect(installed.stdout + installed.stderr, installed.report).toContain('crunes library trust mkt@notes')

    const before = project.run(['run', 'good'], { env: env() })
    expect(before.code, before.report).toBe(1)
    expect(before.stderr).toContain('crunes library trust mkt@notes')

    const trusted = project.run(['-y', 'library', 'trust', 'notes'])
    expect(trusted.stdout, trusted.report).toContain('Trusted mkt@notes')

    const after = project.run(['run', 'good'], { env: env() })
    expect(after.code, after.report).toBe(0)
    expect(after.stdout).toContain('lines: 2')
    expect(logged()).toEqual(['open a', 'close a'])
  })

  it('ends with status 77 and the command that allows it', () => {
    clearLog()
    const result = project.run(['run', 'denied'], { env: env() })
    expect(result.code, result.report).toBe(77)
    expect(result.stderr).toContain(`crunes permissions allow denied 'notes.open:b'`)
    expect(logged()).toEqual([''])

    const allowed = project.run(['permissions', 'allow', 'denied', 'notes.open:b'])
    expect(allowed.stdout + allowed.stderr, allowed.report).not.toContain('no effect')
    const again = project.run(['run', 'denied'], { env: env() })
    expect(again.code, again.report).toBe(0)
  })

  it('is closed when a time limit ends the rune', () => {
    clearLog()
    const result = project.run(['run', 'stuck'], { env: env() })
    expect(result.code, result.report).toBe(124)
    expect(logged()).toEqual(['open c', 'close c'])
  })

  it('stays open between the inputs of a REPL', () => {
    clearLog()
    const result = project.run(['repl', 'session'], { env: env(), input: 'one\ntwo\n' })
    expect(result.stdout + result.stderr, result.report).toContain('line 2')
    expect(logged()).toEqual(['open d', 'close d'])
  })

  it('is found through the config folder of --ccd', () => {
    const elsewhere = path.join(project.dir, '..', 'elsewhere')
    mkdirSync(elsewhere, { recursive: true })
    const result = project.run(['--ccd', project.dir, 'run', 'good'], { cwd: elsewhere, env: env() })
    expect(result.code, result.report).toBe(0)
  })

  it('imports its npm packages from where crunes installed them', () => {
    // A library in a folder of its own has its packages elsewhere, in crunes's own folder.
    const base = path.join(project.dir, '..', 'packages')
    writeFiles(base, {
      'pack/.crunes-package/manifest.json': { format: '1', kind: 'library', main: 'index.js', native: 'native.js' },
      'pack/index.js': `export { default as pack } from '@native'`,
      'pack/native.js': `export default $ => ({ load: { permission: name => 'pack.load:' + name, run: async name => (await $.import(name)).default } })`,
      'cache/node_modules/esm-only/package.json': { name: 'esm-only', type: 'module', exports: { import: './main.js' } },
      'cache/node_modules/esm-only/main.js': `import dep from 'dep'\nexport default 'esm with ' + dep`,
      'cache/node_modules/dep/index.js': `module.exports = 'dep'`,
    })
    const other = makeProject({
      '.crunes/config.json': { libraries: { 'mkt@pack': true }, runes: { load: runeEntry('load', ['pack.load:*']) } },
      [runePath('load')]: `import { pack } from '@lib/pack'
export async function run() {
  let missing
  try { await pack.load('absent') } catch (err) { missing = err.message }
  return [await pack.load('esm-only'), await pack.load('dep'), missing].join('\\n')
}`,
    })
    other.writeStore({ 'packages.json': { format: '1', libraries: { 'mkt@pack': { version: '1.0.0', path: path.join(base, 'pack'), cacheDir: path.join(base, 'cache'), local: true } } } })
    other.run(['-y', 'library', 'trust', 'pack'])
    const result = other.run(['run', 'load'])
    other.cleanup()
    expect(result.stdout, result.report).toContain('esm with dep\ndep\nThe library "mkt@pack" needs the npm package "absent", which is not installed.')
  })

  it('can be mocked in the unit tests of a rune', () => {
    writeFiles(project.dir, {
      'rune.mjs': `import { notes } from '@lib/notes'\nexport const run = async () => (await notes.open('x')).title + notes.kind`,
      'rune.test.mjs': `
import test from 'node:test'
import assert from 'node:assert'
import { pathToFileURL } from 'node:url'
const { setupCrunesTest } = await import(pathToFileURL(process.env.CRUNES_TEST).href)
await assert.rejects(import('./rune.mjs'), /Mock @lib\\/notes before importing the rune/)
const mocked = title => setupCrunesTest({ libraries: { notes: { notes: { open: async () => ({ title }), kind: '!' } } } })
mocked('one')
const { run } = await import('./rune.mjs?again')
test('first', async () => assert.equal(await run(), 'one!'))
test('second', async () => { mocked('two'); assert.equal(await run(), 'two!') })
`,
    })
    const result = spawnSync(process.execPath, ['--test', 'rune.test.mjs'], {
      cwd: project.dir, encoding: 'utf8', env: { ...process.env, CRUNES_TEST: path.join(PACKAGE_DIR, 'dist', 'test', 'index.js') },
    })
    expect(result.status, result.stdout + result.stderr).toBe(0)
  })

  it('is shown by docs, list, search and doctor', () => {
    expect(project.run(['docs', 'library']).stdout).toContain('@lib/notes  Notebooks (mkt@notes)')
    expect(project.run(['docs', 'lib', 'notes']).stdout).toContain('open(title: string): Promise<Note>')
    expect(project.run(['lib', 'list']).stdout).toContain('mkt@notes  v1.0.0 [enabled: project] (native code: trusted)')
    expect(project.run(['marketplace', 'search', 'note']).stdout).toContain('library  mkt@notes  Notebooks')
    const doctor = project.run(['doctor'])
    expect(doctor.stdout + doctor.stderr).toContain('library mkt@notes native code trusted')
  })
})

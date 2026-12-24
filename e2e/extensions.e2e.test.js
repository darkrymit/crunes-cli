import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { makeProject, runeEntry, runePath } from './helpers.js'

// A plugin with an extension that keeps notes in memory and writes down what is opened and closed.
let project, logFile
const env = () => ({ NOTES_LOG: logFile })
const logged = () => { try { return readFileSync(logFile, 'utf8').trim().split('\n') } catch { return [] } }
const clearLog = () => writeFileSync(logFile, '')

const HOST = `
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
const PLUGIN = {
  format: '1', name: 'notebook', version: '1.0.0', runes: {},
  extension: { name: 'notes', description: 'Notebooks', host: 'host.js', functions: { open: 'open(title): a notebook with add(line)' } },
}
const rune = body => `import { notes } from '@utils'\nexport async function run() { ${body} }\n`

beforeAll(() => {
  project = makeProject({
    '.crunes/config.json': {
      plugins: { 'mkt@notebook': true },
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
    [runePath('session')]: `import { notes } from '@utils'
let note
export async function run() { return 'no' }
export async function repl() { note = await notes.open('d') }
export async function inputRepl({ type, text }) { if (type === 'line') console.log('line ' + await note.add(text)) }
`,
  })
  const plugin = path.join(project.dir, '..', 'plugin')
  mkdirSync(path.join(plugin, '.crunes-plugin'), { recursive: true })
  writeFileSync(path.join(plugin, '.crunes-plugin', 'plugin.json'), JSON.stringify(PLUGIN))
  writeFileSync(path.join(plugin, 'host.js'), HOST)
  writeFileSync(path.join(plugin, 'package.json'), '{ "type": "module" }')
  project.writeStore({ 'plugins.json': { format: '1', plugins: { 'mkt@notebook': { version: '1.0.0', path: plugin, cacheDir: plugin, local: true, consentedPermissions: {} } } } })
  logFile = path.join(project.dir, '..', 'log.txt')
  clearLog()
})
afterAll(() => project.cleanup())

describe('an extension of a plugin', () => {
  it('runs only after crunes plugin trust', () => {
    const before = project.run(['run', 'good'], { env: env() })
    expect(before.code, before.report).toBe(1)
    expect(before.stderr).toContain('crunes plugin trust notebook')

    const trusted = project.run(['-y', 'plugin', 'trust', 'notebook'])
    expect(trusted.stdout, trusted.report).toContain('Trusted the extension "notes" of mkt@notebook')

    const after = project.run(['run', 'good'], { env: env() })
    expect(after.code, after.report).toBe(0)
    expect(after.stdout).toContain('lines: 2')
    expect(logged()).toEqual(['open a', 'close a'])
  })

  it('ends with status 77 and the command that allows it', () => {
    clearLog()
    const result = project.run(['run', 'denied'], { env: env() })
    expect(result.code, result.report).toBe(77)
    expect(result.stderr).toContain(`crunes config allow denied 'notes.open:b'`)
    expect(logged()).toEqual([''])

    const allowed = project.run(['config', 'allow', 'denied', 'notes.open:b'])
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

  it('finds the plugin through the config folder of --ccd', () => {
    const elsewhere = path.join(project.dir, '..', 'elsewhere')
    mkdirSync(elsewhere, { recursive: true })
    const result = project.run(['--ccd', project.dir, 'run', 'good'], { cwd: elsewhere, env: env() })
    expect(result.code, result.report).toBe(0)
  })

  it('imports its npm packages from where crunes installed them', () => {
    // A plugin in a folder of its own has its packages elsewhere, in crunes's own folder.
    const plugin = path.join(project.dir, '..', 'packages')
    const cache = path.join(project.dir, '..', 'cache')
    const write = (file, body) => {
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body))
    }
    write(path.join(plugin, '.crunes-plugin', 'plugin.json'), {
      format: '1', runes: {}, extension: { name: 'pack', host: 'host.js', functions: { load: 'load(name): what the package exports' } },
    })
    write(path.join(plugin, 'host.js'), `export default $ => ({ load: { permission: name => 'pack.load:' + name, run: async name => (await $.import(name)).default } })`)
    write(path.join(cache, 'node_modules', 'esm-only', 'package.json'), { name: 'esm-only', type: 'module', exports: { import: './main.js' } })
    write(path.join(cache, 'node_modules', 'esm-only', 'main.js'), `import dep from 'dep'\nexport default 'esm with ' + dep`)
    write(path.join(cache, 'node_modules', 'dep', 'index.js'), `module.exports = 'dep'`)
    const other = makeProject({
      '.crunes/config.json': { plugins: { 'mkt@packages': true }, runes: { load: runeEntry('load', ['pack.load:*']) } },
      [runePath('load')]: `import { pack } from '@utils'
export async function run() {
  let missing
  try { await pack.load('absent') } catch (err) { missing = err.message }
  return [await pack.load('esm-only'), await pack.load('dep'), missing].join('\\n')
}`,
    })
    other.writeStore({ 'plugins.json': { format: '1', plugins: { 'mkt@packages': { version: '1.0.0', path: plugin, cacheDir: cache, local: true, consentedPermissions: {} } } } })
    other.run(['-y', 'plugin', 'trust', 'packages'])
    const result = other.run(['run', 'load'])
    other.cleanup()
    expect(result.stdout, result.report).toContain('esm with dep\ndep\nThe plugin "mkt@packages" needs the npm package "absent", which is not installed.')
  })

  it('is shown by docs, plugin list and doctor', () => {
    expect(project.run(['docs', 'utils']).stdout).toContain('notes  Notebooks (mkt@notebook)')
    expect(project.run(['docs', 'utils', 'notes']).stdout).toContain('open(title): a notebook with add(line)')
    expect(project.run(['plugin', 'list']).stdout).toContain('(extension: notes)')
    const doctor = project.run(['doctor'])
    expect(doctor.stdout + doctor.stderr).toContain('extension "notes" trusted')
  })
})

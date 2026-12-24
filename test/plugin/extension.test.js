import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

// A store with a plugin that has an extension, and projects that turn it on or do not.
const root = mkdtempSync(join(tmpdir(), 'crunes-extension-'))
const store = join(root, 'store')
const pluginDir = join(root, 'plugin')
const otherDir = join(root, 'other')
const project = join(root, 'project')
const without = join(root, 'without')
const log = join(root, 'log.txt')
const write = (file, body) => {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body))
}

const HOST = `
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
  begin: { permission: 'notes.open:x', run: async () => 'host only' },
})
`
const SANDBOX = `
export default ({ open, save, liar }) => ({
  save, liar,
  async open(title) {
    const note = await open(title)
    return Object.assign(note, { async transaction(fn) {
      try { const result = await fn(note); await note.add('COMMIT'); return result }
      catch (err) { await note.add('ROLLBACK'); throw err }
    } })
  },
  where: () => [typeof process, typeof require, typeof Buffer].join(),
})
`
const EXTENSION = {
  name: 'notes',
  description: 'Notebooks kept somewhere else',
  host: 'extension/host.js',
  sandbox: 'extension/sandbox.js',
  functions: {
    open: 'open(title): a notebook with add(line), rows() and close()',
    save: 'save(name, stream): the text it kept',
    liar: 'liar(): asks for the wrong permission',
    where: 'where(): what the sandbox half sees',
  },
}
const plugin = extension => ({ format: '1', runes: { own: { run: 'runes/own.rune.js' } }, extension })
const registered = path => ({ version: '1.0.0', path, cacheDir: path, local: true, consentedPermissions: {} })
const writeRegistry = plugins => write(join(store, 'plugins.json'), { format: '1', plugins })
const logged = () => { try { return readFileSync(log, 'utf8').trim().split('\n') } catch { return [] } }

let runRune, trust, loadConfig
/** Run a rune of the project whose body is `body`; it may use what `imports` names. */
async function rune(body, { imports = 'notes', allow = ['notes.open:*', 'notes.save:all'], dir = project, extra = '' } = {}) {
  write(join(dir, '.crunes', 'runes', 'r.rune.js'), `import { ${imports} } from '@utils'\n${extra}\nexport async function run() { ${body} }\n`)
  const config = loadConfig(dir)
  config.runes = { r: { run: { command: '.crunes/runes/r.rune.js', permissions: { allow } } } }
  // The command of an entry is relative to its config folder.
  const [section] = await runRune(dir, config, 'r', [], { configDir: join(dir) })
  return section?.data.content
}

beforeAll(async () => {
  process.env.CRUNES_STORE = store
  process.env.NOTES_LOG = log
  write(join(pluginDir, 'runes', 'own.rune.js'), `import { notes } from '@utils'\nexport async function run() { await notes.open('own'); return 'own' }\n`)
  write(join(project, '.crunes', 'config.json'), { plugins: { 'mkt@notebook': true } })
  write(join(without, '.crunes', 'config.json'), {})
  ;({ runRune } = await import('../../src/rune/resolver.js'))
  ;({ loadConfig } = await import('../../src/core/config.js'))
  const { handler } = await import('../../src/plugin/commands/trust.js')
  trust = async () => {
    const said = []
    vi.spyOn(console, 'log').mockImplementation(line => said.push(line))
    await handler({ name: 'notebook', yes: true })
    vi.restoreAllMocks()
    return said.join('\n')
  }
})

beforeEach(async () => {
  process.env.CRUNES_STORE = store
  rmSync(log, { force: true })
  write(join(pluginDir, '.crunes-plugin', 'plugin.json'), plugin(EXTENSION))
  write(join(pluginDir, 'extension', 'host.js'), HOST)
  write(join(pluginDir, 'extension', 'sandbox.js'), SANDBOX)
  writeRegistry({ 'mkt@notebook': registered(pluginDir) })
  await trust()
})
afterEach(() => { vi.restoreAllMocks() })
afterAll(() => { rmSync(root, { recursive: true, force: true }) })

describe('the extension in plugin.json', () => {
  const refused = async (change, message) => {
    const { validatePluginJson } = await import('../../src/plugin/manifest.js')
    expect(() => validatePluginJson(plugin({ ...EXTENSION, ...change }))).toThrow(message)
  }

  it('is accepted with and without a sandbox half', async () => {
    const { validatePluginJson } = await import('../../src/plugin/manifest.js')
    validatePluginJson(plugin(EXTENSION))
    validatePluginJson(plugin({ ...EXTENSION, sandbox: undefined }))
  })

  it.each([
    ['a name crunes uses', { name: 'fs' }, 'extension: "fs" is a name crunes uses itself'],
    ['a name that cannot be imported', { name: 'my-notes' }, 'extension: name must be'],
    ['no host half', { host: undefined }, 'extension: host must be'],
    ['a host half outside the plugin', { host: '../host.js' }, 'extension: host must be'],
    ['a sandbox half that is no module', { sandbox: 'x.json' }, 'extension: sandbox must be'],
    ['no functions', { functions: {} }, 'extension: functions must'],
    ['a function without a description', { functions: { open: '' } }, 'extension: functions must'],
    ['a misspelled field', { hosts: 'x.js' }, 'extension has unknown field "hosts"'],
  ])('is refused with %s', (_, change, message) => refused(change, message))

  it('may not use any name @utils exports', async () => {
    const { UTILS_NAMES } = await import('../../src/core/utils-names.js')
    const bootstrap = readFileSync(new URL('../../src/rune/isolation/utils-bootstrap.js', import.meta.url), 'utf8')
    const exported = [...bootstrap.matchAll(/^export (?:const )?\{([^}]+)\}/gm)].flatMap(([, names]) => names.split(',').map(name => name.trim()))
    expect([...UTILS_NAMES].sort()).toEqual(exported.sort())
  })
})

describe('a rune that uses an extension', () => {
  it('gets plain data back, with dates and bytes', async () => {
    expect(await rune(`
      const note = await notes.open('a'); await note.add('hello')
      const [row] = await note.rows(); await note.close()
      return [row.line, row.at instanceof Date, row.bytes instanceof Uint8Array, row.bytes.buffer.byteLength, row.size === 1n, row.none].join()
    `)).toBe('hello,true,true,2,true,')
  })

  it('does not load the extension when it calls nothing', async () => {
    expect(await rune('return "idle " + Object.keys(notes)')).toBe('idle save,liar,open,where')
    expect(logged()).toEqual([''].slice(1))
  })

  it('may import it under another name, over several lines, and from a file of its own', async () => {
    write(join(project, '.crunes', 'runes', 'helper.js'), `import { notes } from '@utils'\nexport const same = other => other === notes\n`)
    expect(await rune('return String(same(book) && typeof fs.read)', {
      imports: '\n  fs, // files\n  notes as book,\n', extra: `import { same } from './helper.js'`, allow: ['fs.read:**'],
    })).toBe('function')
  })

  it('has no Node in the sandbox half', async () => {
    expect(await rune('return notes.where()')).toBe('undefined,undefined,undefined')
  })

  it('works in a rune of the plugin itself', async () => {
    const config = loadConfig(project)
    config.runes = { 'mkt@notebook:own': { run: { permissions: { allow: ['notes.open:own'] } } } }
    const [section] = await runRune(project, config, 'notebook:own', [])
    expect(section.data.content).toBe('own')
  })

  it('may run its own code in the middle, as in a transaction', async () => {
    expect(await rune(`
      const note = await notes.open('a')
      try { await note.transaction(async n => { await n.add('x'); throw new Error('changed my mind') }) } catch (err) { return err.message }
    `)).toBe('changed my mind')
    expect(logged()).toEqual(['loaded', 'open a', 'ROLLBACK', 'close a'].slice(logged()[0] === 'loaded' ? 0 : 1))
  })

  it('gets the name, message and code of an error', async () => {
    expect(await rune(`const note = await notes.open('a'); try { await note.add('BROKEN') } catch (err) { return [err instanceof Error, err.name, err.message, err.code].join() }`))
      .toBe('true,DatabaseError,cannot write,E_NOTE')
  })
})

describe('permissions of an extension', () => {
  it('refuses what the rune was not allowed, before the function runs', async () => {
    await expect(rune(`await notes.open('secret')`, { allow: ['notes.open:a'] })).rejects.toThrow(`'notes.open:secret' is not permitted.`)
    expect(logged()).not.toContain('open secret')
  })

  it('prints the command that allows it', async () => {
    const { denialFields } = await import('../../src/rune/commands/denial-hint.js')
    expect(denialFields(`'notes.openAll:x' is not permitted.`, { key: 'r' }).hint).toBe(`crunes config allow r 'notes.openAll:x'`)
  })

  it('takes a deny over an allow', async () => {
    const { makePermissionChecker } = await import('../../src/rune/permissions/permissions.js')
    const check = makePermissionChecker({ allow: ['notes.open:*'], deny: ['notes.open:secret'] }, { dir: project })
    check('notes.open', 'a')
    expect(() => check('notes.open', 'secret')).toThrow('is not permitted')
    expect(() => check('notes.save', 'a')).toThrow('is not permitted')
  })

  it('refuses an extension that asks for a permission of another name', async () => {
    await expect(rune('await notes.liar()', { allow: ['*'] })).rejects.toThrow('must name a permission that starts with "notes."')
  })

  it('does not reach past the functions the extension offers', async () => {
    expect(await rune(`
      const note = await notes.open('a')
      const tries = []
      for (const args of [['notes', 0, 'constructor'], ['notes', 0, 'toString'], ['notes', 1, 'constructor'], ['notes', 1, '__proto__'], ['nope', 0, 'open']]) {
        const answer = await $__utils_extension.apply(undefined, [...args, [], []], { arguments: { copy: true }, result: { promise: true, copy: true } })
        tries.push(Boolean(answer.error))
      }
      return tries.join()
    `)).toBe('true,true,true,true,true')
  })

  it('knows the permission when a rule is added', async () => {
    const { grantWarnings } = await import('../../src/rune/permissions/grant-advice.js')
    expect(grantWarnings('notes.open:a', 'allow', ['notes'])).toEqual([])
    expect(grantWarnings('notes.open', 'allow', ['notes'])[0]).toContain('needs a value')
    expect(grantWarnings('nots.open:a', 'allow', ['notes'])[0]).toContain('has no effect')
  })
})

describe('what may cross', () => {
  it('refuses a Node object, naming it', async () => {
    await expect(rune(`const note = await notes.open('a'); await note.socket()`)).rejects.toThrow('"notes" returned an EventEmitter, which a rune cannot receive')
  })

  it('refuses a function a rune hands over', async () => {
    await expect(rune(`const note = await notes.open('a'); await note.add(() => 1)`)).rejects.toThrow('"notes" was given a Function')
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

describe('trust in an extension', () => {
  it('is needed before a rune that uses it starts', async () => {
    writeRegistry({ 'mkt@notebook': registered(pluginDir) })
    await expect(rune(`return 'ran'`)).rejects.toThrow(
      /The extension "notes" of the plugin "mkt@notebook" runs outside the sandbox, with your full access, and has not been trusted\.\n.*crunes plugin trust notebook/
    )
    expect(logged()).toEqual([])
  })

  it('ends when its host half changes', async () => {
    write(join(pluginDir, 'extension', 'host.js'), HOST + '\n// changed\n')
    await expect(rune(`return 'ran'`)).rejects.toThrow('has changed since it was trusted')
  })

  it('stays when only a description changes', async () => {
    write(join(pluginDir, '.crunes-plugin', 'plugin.json'), plugin({ ...EXTENSION, description: 'other words' }))
    expect(await rune(`return 'ran'`)).toBe('ran')
  })

  it('survives an update that leaves it alone', async () => {
    const { registerPlugin } = await import('../../src/plugin/registry.js')
    await registerPlugin({ marketplaceName: 'mkt', name: 'notebook', version: '1.1.0', path: pluginDir, local: true })
    expect(await rune(`return 'ran'`)).toBe('ran')
  })

  it('shows the host half for review', async () => {
    writeRegistry({ 'mkt@notebook': registered(pluginDir) })
    const said = await trust()
    expect(said).toContain('mkt@notebook, extension "notes" — untrusted')
    expect(said).toContain('│ export default $ => ({')
    expect(said).toContain('Trusted the extension "notes"')
    expect(await trust()).toContain('already trusted')
  })

  it('is asked for at install and checked by doctor', async () => {
    const { formatConsentScreen } = await import('../../src/plugin/consent.js')
    expect(formatConsentScreen('notebook', plugin(EXTENSION))).toMatch(/Extension "notes"[\s\S]*crunes plugin trust notebook/)
    const { checkPluginNativeTrust } = await import('../../src/cli/commands/doctor.js')
    const config = loadConfig(project)
    expect(await checkPluginNativeTrust(config)).toEqual([{ ok: true, message: 'plugin mkt@notebook extension "notes" trusted' }])
    writeRegistry({ 'mkt@notebook': registered(pluginDir) })
    expect((await checkPluginNativeTrust(config))[0]).toMatchObject({ ok: false, message: expect.stringContaining('crunes plugin trust mkt@notebook') })
  })

  it('is not needed to read the arguments of a rune', async () => {
    writeRegistry({ 'mkt@notebook': registered(pluginDir) })
    const file = join(project, '.crunes', 'runes', 'schema.rune.js')
    write(file, `import { notes } from '@utils'\nexport const args = b => b.option('--x', 'an option')\nexport async function run() {}\n`)
    const { getArgsSchema } = await import('../../src/rune/isolation/runner.js')
    expect(JSON.stringify(await getArgsSchema(file, { allow: [], deny: [] }, project))).toContain('an option')
  })

  it('is needed when args() of a rune calls it', async () => {
    writeRegistry({ 'mkt@notebook': registered(pluginDir) })
    const file = join(project, '.crunes', 'runes', 'calls.rune.js')
    write(file, `import { notes } from '@utils'\nexport const args = async b => { let said; try { await notes.open('a') } catch (err) { said = err.message } return b.option('--x', said) }\nexport async function run() {}\n`)
    const { getArgsSchema } = await import('../../src/rune/isolation/runner.js')
    await getArgsSchema(file, { allow: ['*'], deny: [] }, project).catch(() => {})
    expect(logged()).toEqual([])
  })
})

describe('guidance', () => {
  it('names the plugin to turn on', async () => {
    await expect(rune(`return 'ran'`, { dir: without })).rejects.toThrow('"notes" comes from the plugin "mkt@notebook", which is not turned on here. Turn it on with: crunes plugin enable mkt@notebook')
  })

  it('says so when no plugin has the name', async () => {
    await expect(rune(`return 'ran'`, { imports: 'nots' })).rejects.toThrow('@utils has no "nots"')
  })

  it('leaves an import inside a text alone', async () => {
    expect(await rune('return text.trim()', { imports: 'fs', extra: "const text = `\nimport { nothing } from '@utils'\n`" })).toContain('import { nothing }')
  })

  it('refuses a name that two plugins have', async () => {
    write(join(otherDir, '.crunes-plugin', 'plugin.json'), plugin(EXTENSION))
    writeRegistry({ 'mkt@notebook': registered(pluginDir), 'mkt@other': registered(otherDir) })
    write(join(root, 'both', '.crunes', 'config.json'), { plugins: { 'mkt@notebook': true, 'mkt@other': true } })
    await expect(rune(`return 'ran'`, { dir: join(root, 'both') })).rejects.toThrow('"notes" comes from more than one plugin: mkt@notebook, mkt@other')
  })

  it('lists its functions in crunes docs utils', async () => {
    const { handler } = await import('../../src/docs/commands/utils.js')
    const docs = async options => {
      let out = ''
      vi.spyOn(process.stdout, 'write').mockImplementation(text => { out += text; return true })
      await handler({ configRoot: project, ...options })
      vi.restoreAllMocks()
      return out
    }
    expect(await docs({})).toMatch(/From plugins:\n\n  notes  Notebooks kept somewhere else \(mkt@notebook\)/)
    expect(await docs({ namespaces: ['notes'] })).toContain('  open(title): a notebook with add(line), rows() and close()')
    expect(JSON.parse(await docs({ namespaces: ['notes'], format: 'json' }))[0]).toMatchObject({ kind: 'extension', name: 'notes', plugin: 'mkt@notebook' })
    expect(await docs({ configRoot: without })).not.toContain('notes')
    expect(await docs({ configRoot: without, namespaces: ['notes'] })).toContain('Not turned on here: crunes plugin enable mkt@notebook')
  })

  it('says where db went', async () => {
    const { explainMissingUtil } = await import('../../src/rune/isolation/extensions.js')
    const { message } = explainMissingUtil(new Error("The requested module '@utils' does not provide an export named 'db'"))
    expect(message).toContain('crunes plugin install crunes-plugins@db')
    expect(message).toContain('crunes plugin trust db')
  })

  it('says what does not fit when host and plugin.json differ', async () => {
    write(join(pluginDir, '.crunes-plugin', 'plugin.json'), plugin({ ...EXTENSION, functions: { ...EXTENSION.functions, extra: 'extra()' } }))
    await expect(rune(`return 'ran'`)).rejects.toThrow('The extension "notes" and its plugin.json do not name the same functions: extra')
  })
})

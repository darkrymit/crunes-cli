import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

// A store, a plugin with one native rune and one isolate rune, and a project that enables it.
const root = mkdtempSync(join(tmpdir(), 'crunes-trust-'))
const store = join(root, 'store')
const pluginDir = join(root, 'plugin')
const project = join(root, 'project')
const write = (file, body) => { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, typeof body === 'string' ? body : JSON.stringify(body)) }

let runRune, trust, loadManifest
const config = { plugins: { 'mkt@tools': true }, runes: { 'mkt@tools:hello': { vars: { who: 'project' } } } }
const MANIFEST = {
  format: '1',
  kind: 'plugin',
  dependencies: { left: '1.0.0' },
  runes: {
    hello: { run: { command: 'scripts/hello.sh', argv: ['--from-plugin'] }, args: 'schemas/hello.json', vars: { who: 'plugin' } },
    iso: { run: 'runes/iso.rune.js' },
  },
}
const HELLO = 'echo "argv:$* vars:$CRUNES_VARS root:$CRUNES_PLUGIN_ROOT"\n'
const run = (args = []) => runRune(project, config, 'tools:hello', args)
const trustIt = async () => trust.recordTrust('plugin', 'mkt@tools', await loadManifest(pluginDir))

beforeAll(async () => {
  process.env.CRUNES_STORE = store
  write(join(project, '.crunes', 'config.json'), '{}')
  ;({ runRune } = await import('../../src/rune/resolver.js'))
  ;({ loadManifest } = await import('../../src/package/manifest.js'))
  trust = await import('../../src/package/trust.js')
})
beforeEach(() => {
  process.env.CRUNES_STORE = store
  rmSync(pluginDir, { recursive: true, force: true })
  write(join(pluginDir, '.crunes-package', 'manifest.json'), MANIFEST)
  write(join(pluginDir, 'scripts', 'hello.sh'), HELLO)
  write(join(pluginDir, 'scripts', 'lib', 'helper.sh'), 'echo helper\n')
  write(join(pluginDir, 'schemas', 'hello.json'), '{"positionals":[{"spec":"[rest...]"}]}')
  write(join(pluginDir, 'runes', 'iso.rune.js'), 'export async function run() { return "iso" }\n')
  write(join(store, 'packages.json'), { format: '1', plugins: { 'mkt@tools': { version: '1.0.0', path: pluginDir, cacheDir: pluginDir, local: true, consentedPermissions: {} } } })
  vi.spyOn(process.stderr, 'write').mockReturnValue(true)
})
afterEach(() => { vi.restoreAllMocks() })
afterAll(() => { rmSync(root, { recursive: true, force: true }) })

describe('native code of a plugin', () => {
  it('does not run before it is trusted, and the refusal names the command', async () => {
    await expect(run()).rejects.toThrow('The rune "mkt@tools:hello" runs outside the sandbox, with your full access, and is not trusted yet.\nReview it and trust it with: crunes plugin trust mkt@tools')
  })

  it('runs once trusted, and says on standard error that it is native', async () => {
    await trustIt()
    const [{ data }] = await run(['x'])
    expect(process.stderr.write.mock.calls.join('')).toContain('mkt@tools:hello is a plugin script: it runs natively')
    expect(data.content).toContain('argv:--from-plugin x')
    expect(data.content).toContain('vars:{"who":"project"}')
    expect(data.content).toContain(`root:${pluginDir}`)
  })

  it.each([
    ['its script', () => write(join(pluginDir, 'scripts', 'hello.sh'), 'echo changed\n'), 'scripts/hello.sh'],
    ['a file its script uses', () => write(join(pluginDir, 'scripts', 'lib', 'helper.sh'), 'echo changed\n'), 'scripts/lib/helper.sh'],
    ['a new file beside it', () => write(join(pluginDir, 'scripts', 'new.sh'), 'x'), 'scripts/new.sh'],
    ['its schema', () => write(join(pluginDir, 'schemas', 'hello.json'), '{}'), 'schemas/hello.json'],
    ['how it is started', () => write(join(pluginDir, '.crunes-package', 'manifest.json'), { ...MANIFEST, runes: { hello: { ...MANIFEST.runes.hello, run: { command: 'scripts/hello.sh', argv: ['--other'] } } } }), '.crunes-package/manifest.json'],
  ])('needs trusting again after a change to %s, which is named', async (_, change, file) => {
    await trustIt()
    change()
    await expect(run()).rejects.toThrow(`has code that changed since you trusted it: ${file}.`)
  })

  it('stays trusted when something else changes', async () => {
    await trustIt()
    write(join(pluginDir, '.crunes-package', 'manifest.json'), { ...MANIFEST, runes: { ...MANIFEST.runes, iso: { run: 'runes/iso.rune.js', description: 'new' } } })
    write(join(pluginDir, 'runes', 'iso.rune.js'), 'export async function run() { return "other" }\n')
    write(join(pluginDir, 'scripts', '__pycache__', 'x.pyc'), 'left behind by a run')
    write(join(pluginDir, 'scripts', 'node_modules', 'x', 'index.js'), 'installed')
    await expect(run()).resolves.toBeTruthy()
  })

  it('leaves sandboxed runes of the plugin alone', async () => {
    expect((await runRune(project, config, 'tools:iso', []))[0].data.content).toBe('iso')
  })

  it('is null for a package that has none', async () => {
    expect(trust.trustOf({ path: pluginDir }, { ...MANIFEST, runes: { iso: MANIFEST.runes.iso } })).toBeNull()
  })

  it('is shown for review with its code, the other files and the packages', () => {
    const review = trust.describeNativeCode(pluginDir, MANIFEST)
    expect(review).toContain('rune "hello" runs scripts/hello.sh --from-plugin')
    expect(review).toContain('│ echo "argv:$*')
    expect(review).toContain('Also covered: schemas/hello.json, scripts/lib/helper.sh')
    expect(review).toContain('Not covered: the npm packages it uses, left 1.0.0')
  })
})

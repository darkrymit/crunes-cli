import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CRUNES_BIN, makeProject, runeEntry, runePath } from './helpers.js'

let project
afterEach(() => project?.cleanup())

const GREET = `import { rune } from '@utils'
console.error('code read')
export async function args(b) { return b.option('--name <name>', 'Who to greet', 'you') }
export async function run(args) {
  return rune.guard(args) ?? 'Hello ' + args.name
}`
const greeter = () => makeProject({
  '.crunes/config.json': { runes: { greet: runeEntry('greet') } },
  [runePath('greet')]: GREET,
})

describe('run', () => {
  it('exits 2 for an option the rune does not have, and says so', () => {
    project = greeter()
    const wrong = project.run(['run', 'greet', '--nmae', 'Ada'])
    expect(wrong.code, wrong.report).toBe(2)
    expect(wrong.stdout).toContain('Unknown option: --nmae')
    expect(project.run(['run', '--format', 'json', 'greet', '--nmae', 'Ada']).code).toBe(2)

    const right = project.run(['run', 'greet', '--name', 'Ada'])
    expect(right.code, right.report).toBe(0)
    expect(right.stdout).toContain('Hello Ada')
  })

  it('suggests the rune that was meant, and names those of plugins too', () => {
    project = greeter()
    project.writeStore({
      'tools/.crunes-package/manifest.json': { format: '1', kind: 'plugin', name: 'tools', runes: { show: { run: { command: 'show.rune.js' } } } },
      'packages.json': { format: '1', plugins: { 'mkt@tools': { version: '1.0.0', path: path.join(project.dir, '../store/tools'), local: true } } },
    })
    const config = JSON.parse(readFileSync(path.join(project.dir, '.crunes/config.json'), 'utf8'))
    project.write({ '.crunes/config.json': { ...config, plugins: { 'mkt@tools': true } } })

    const own = project.run(['run', 'gret'])
    expect(own.code, own.report).toBe(1)
    expect(own.stderr).toContain('Unknown key: "gret". Did you mean "greet"? Available: greet, tools:show.')
    expect(project.run(['run', 'shwo']).stderr).toContain('Did you mean "tools:show"?')
    expect(project.run(['run', 'zzzzzzz']).stderr).not.toContain('Did you mean')
  })

  it("reads a new rune's code once, and its help works on that first run", () => {
    project = greeter()
    const first = project.run(['run', 'greet', '--help'])
    expect(first.code, first.report).toBe(0)
    expect(first.stdout).toContain('--name <name>')
    expect(first.stderr.match(/code read/g)).toHaveLength(1)
  })

  it('points at the broken config file instead of suggesting a new one', () => {
    project = makeProject({ '.crunes/config.json': '{ "runes": { }' })
    const result = project.run(['run', 'greet'])
    expect(result.code, result.report).toBe(1)
    expect(result.stderr).toContain('config.json is invalid JSON')
    expect(result.stderr).toContain('crunes doctor')
    expect(result.stderr).not.toContain('crunes init')
  })
})

describe('list', () => {
  it('prints an empty JSON list when there are no runes', () => {
    project = makeProject({ '.crunes/config.json': { runes: {} } })
    const result = project.run(['list', '--format', 'json'])
    expect(result.code, result.report).toBe(0)
    expect(JSON.parse(result.stdout)).toEqual([])
  })
})

describe('-v', () => {
  it('is --verbose before the rune, and the rune\'s own after it', () => {
    project = makeProject({
      '.crunes/config.json': { runes: { echo: runeEntry('echo') } },
      [runePath('echo')]: 'export async function run(args) { return JSON.stringify(args.$raw ?? args) }',
    })
    const before = project.run(['run', '-v', 'echo'])
    expect(before.code, before.report).toBe(0)
    expect(before.stderr).toContain('[crunes:debug]')
    const after = project.run(['run', 'echo', '-v'])
    expect(after.stdout, after.report).toContain('v')
    expect(after.stdout).not.toContain('verbose')
  })
})

describe('options a rune does not declare', () => {
  const withArgs = args => makeProject({
    '.crunes/config.json': { runes: { todos: runeEntry('todos') } },
    [runePath('todos')]: `${args}
export async function run(args) { return 'RAN ' + JSON.stringify(args) }`,
  })
  const DECLARED = `export function args(b) {
  return b.option('-n, --limit <number>', 'How many').option('--dry-run', 'Try').option('--no-color', 'Plain')
    .positional('[files...]', 'Files').command('pass', 'Pass on', c => c.allowUnknownOptions())
}`

  it('stop the rune before it runs', () => {
    project = withArgs(DECLARED)
    const typo = project.run(['run', 'todos', '--limt', '3'])
    expect(typo.code, typo.report).toBe(2)
    expect(typo.stdout).toContain('--limt')
    expect(typo.stdout).not.toContain('RAN')
  })

  it('leave every declared spelling alone', () => {
    project = withArgs(DECLARED)
    const result = project.run(['run', 'todos', '-n', '3', '--dry-run', '--no-color', 'file.js', '--', '--other'])
    expect(result.code, result.report).toBe(0)
    expect(result.stdout).toContain('"limit":3')
  })

  it('reach a command that allows them, and a rune without args()', () => {
    project = withArgs(DECLARED)
    expect(project.run(['run', 'todos', 'pass', '--anything']).stdout).toContain('"anything":true')
    project.cleanup()
    project = withArgs('')
    expect(project.run(['run', 'todos', '--anything']).stdout).toContain('"anything":true')
  })

  it('are judged by the options the rune has now, not by an older schema', () => {
    project = makeProject({
      '.crunes/config.json': { runes: { r: runeEntry('r', ['fs.read:.crunes/**']) } },
      [runePath('r')]: `import { add } from './options.js'
export function args(b) { return add(b) }
export async function run(args) { return 'RAN ' + JSON.stringify(args) }`,
      '.crunes/runes/r/src/options.js': `export const add = b => b.option('--one', 'One')`,
    })
    expect(project.run(['run', 'r', '--one']).code).toBe(0)
    project.write({ '.crunes/runes/r/src/options.js': `export const add = b => b.option('--two', 'Two')` })
    for (let i = 0; i < 2; i++) {
      const result = project.run(['run', 'r', '--two'])
      expect(result.code, result.report).toBe(0)
    }
    expect(project.run(['run', 'r', '--one']).code).toBe(2)
    expect(project.run(['run', 'r', '--help']).stdout).toContain('--two')
  })

  it.each([
    [`'--maxItems <n>', 'Most', '5'`, []],
    [`'--maxItems <n>', 'Most'`, ['--max-items', '5']],
    [`'--no-dry-run', 'Really'`, ['--no-dry-run']],
    [`'--API-KEY <k>', 'Key'`, ['--API-KEY', 'a']],
    [`'-n, --dry-run', 'Try'`, ['-n']],
  ])('are not found in %s given %j', (option, given) => {
    project = withArgs(`export function args(b) { return b.option(${option}) }`)
    const result = project.run(['run', 'todos', ...given])
    expect(result.code, result.report).toBe(0)
  })

  it('include one that differs only by a missing hyphen', () => {
    project = withArgs(DECLARED)
    expect(project.run(['run', 'todos', '--dryrun']).code).toBe(2)
  })

  it('do not include --help, which prints the help instead of running', () => {
    project = withArgs(DECLARED)
    for (const flags of [['--help'], ['-h'], ['--help', 'pass']]) {
      const result = project.run(['run', 'todos', ...flags])
      expect(result.code, result.report).toBe(0)
      expect(result.stdout).toContain('How many')
      expect(result.stdout).not.toContain('RAN')
    }
  })
})

describe('a script rune that ends with a status of its own', () => {
  it('passes it on in every format, and to a rune that calls it', () => {
    project = makeProject({
      '.crunes/config.json': { runes: { check: { run: './check.mjs' }, caller: runeEntry('caller', ['rune.run:check']) } },
      'check.mjs': `console.log('checked'); process.exit(7)`,
      [runePath('caller')]: `import { rune } from '@utils'
export async function run() { return 'ended with ' + (await rune.exec('check')).exitCode }`,
    })
    for (const format of ['text', 'json', 'jsonl']) {
      const result = project.run(['run', '--format', format, 'check'])
      expect(result.code, result.report).toBe(7)
      if (format !== 'text') expect(JSON.parse(result.stdout)).toMatchObject({ type: 'error', code: 'RUN_FAILED' })
    }
    expect(project.run(['run', 'caller']).stdout.trim()).toBe('ended with 7')
  })
})

describe('wrong usage', () => {
  it.each([
    ['run', ['--bogus', '--format', 'json', 'greet'], '--bogus'],
    ['run', ['--format=jsonl', '--sectoin', 'a', 'greet'], '--sectoin'],
    ['run', ['--format', 'json', '-s'], 'Missing value for -s'],
    ['repl', ['--bogus', '--format', 'jsonl', 'greet'], '--bogus'],
    ['repl', ['--format', 'jsonl'], 'Missing required argument'],
  ])('of %s %j is an error a program can read', (command, args, message) => {
    project = greeter()
    const result = project.run([command, ...args])
    expect(result.code, result.report).toBe(2)
    expect(JSON.parse(result.stdout)).toMatchObject({ type: 'error', code: 'USAGE_ERROR', message: expect.stringContaining(message) })
  })

  it('prints no JSON when none was asked for, nor for a format given to the rune', () => {
    project = greeter()
    for (const args of [['--bogus', 'greet'], ['--bogus', 'greet', '--format', 'json']]) {
      const result = project.run(['run', ...args])
      expect(result.code, result.report).toBe(2)
      expect(result.stdout).not.toContain('{')
    }
  })
})

describe('repl', () => {
  it('is not affected by a json default meant for runs', () => {
    project = makeProject({
      '.crunes/config.json': { runes: { shell: { ...runeEntry('shell'), repl: runePath('shell') } } },
      [runePath('shell')]: `export async function run() {}
export async function inputRepl({ type, text }) { if (type === 'line') console.log('got ' + text) }`,
    })
    const result = project.run(['repl', 'shell'], { input: 'x\n', env: { CRUNES_FORMAT: 'json' } })
    expect(result.code, result.report).toBe(0)
    expect(result.report).toContain('got x')
  })

  it('refuses the json format', () => {
    project = greeter()
    const result = project.run(['repl', '--format', 'json', 'greet'])
    expect(result.code, result.report).toBe(2)
    expect(result.stderr).toContain('--format jsonl')
  })
})

describe('a rune that fails', () => {
  const failing = statement => makeProject({
    '.crunes/config.json': { runes: { r: { ...runeEntry('r'), repl: runePath('r') } } },
    [runePath('r')]: `function broken() {\n  ${statement}\n}\nexport async function run() { broken() }\nexport async function inputRepl({ type }) { if (type === 'line') broken() }`,
  })
  const PLACE = `at ${runePath('r')}:2:`

  it('says where when it is a mistake in the code, also in a REPL', () => {
    project = failing('undefined.foo')
    const run = project.run(['run', 'r'])
    expect(run.stderr, run.report).toContain("Cannot read properties of undefined (reading 'foo')")
    expect(run.stderr).toContain(PLACE)
    expect(JSON.parse(project.run(['run', '--format', 'json', 'r']).stdout).message).toContain(PLACE)
    expect(project.run(['repl', 'r'], { input: 'x\n' }).stderr).toContain(PLACE)
  })

  it('says only what it means to say when it throws a message of its own', () => {
    project = failing("throw new Error('file is required')")
    expect(project.run(['run', 'r']).stderr).toBe('[err] Rune "r" failed: \nfile is required\n')
  })
})

describe('list and doctor', () => {
  it('list prints no colour and no boxes into a pipe', () => {
    project = greeter()
    const result = spawnSync(process.execPath, [CRUNES_BIN, 'list'], { cwd: project.dir, encoding: 'utf8', env: { ...process.env, CRUNES_STORE: path.join(project.dir, 'store') } })
    expect(result.stdout).toMatch(/^greet\t/)
    expect(result.stdout).not.toMatch(/[\u001b│─]/)
  })

  it('doctor reports a rune that cannot be read, or is not there', () => {
    project = makeProject({
      '.crunes/config.json': { runes: { fine: runeEntry('fine'), typo: runeEntry('typo'), gone: runeEntry('gone'), shell: { ...runeEntry('fine'), repl: runePath('typo') } } },
      [runePath('fine')]: "import { fs } from '@utils'\nexport async function run() {}",
      [runePath('typo')]: 'export async function run( { return 1 }',
    })
    const result = project.run(['doctor'])
    expect(result.code, result.report).toBe(1)
    const out = result.stdout + result.stderr
    expect(out).toContain('[ok] fine → isolate')
    expect(out).toMatch(/\[err\] typo: SyntaxError|\[err\] typo: Unexpected/)
    expect(out).toMatch(/\[err\] gone: .*does not exist/)
    expect(out).toMatch(/\[err\] shell: /)
  })
})

describe('config writes', () => {
  const config = () => readFileSync(path.join(project.dir, '.crunes/config.json'), 'utf8')

  it.each([
    [['config', 'set', 'runes.echo', '{"repl":"echo.rune.js"}'], 'has no run block'],
    [['config', 'set', 'runes.greet.bogus', '1'], 'unknown key "bogus"'],
    [['config', 'set', 'runes.greet.run.timeout', '"soon"'], 'must be a number'],
    [['config', 'unset', 'runes.greet.run'], 'has no run block'],
    [['permissions', 'allow', 'gret', 'fs.read:x'], 'Not saved: there is no rune "gret" in this config. Did you mean "greet"?'],
    [['permissions', 'deny', 'zzzzzzz', 'fs.read:x'], 'Not saved: there is no rune "zzzzzzz" in this config.'],
  ])('that would break the config are refused in plain words, and change nothing: %j', (args, message) => {
    project = greeter()
    const before = config()
    const result = project.run(args)
    expect(result.code, result.report).toBe(1)
    expect(result.stderr).toContain('Not saved')
    expect(result.stderr).toContain(message)
    expect(result.stderr).not.toMatch(/FATAL|\n {4}at /)
    expect(config()).toBe(before)
    expect(project.run(['run', 'greet']).code).toBe(0)
  })

  it('may repair a config that is already broken, one step at a time', () => {
    project = greeter()
    const broken = JSON.parse(config())
    broken.runes.one = { repl: 'one.rune.js' }
    broken.runes.two = { repl: 'two.rune.js' }
    project.write({ '.crunes/config.json': broken })
    expect(project.run(['run', 'greet']).code).toBe(1)
    for (const rune of ['one', 'two']) {
      const result = project.run(['config', 'unset', `runes.${rune}`])
      expect(result.code, result.report).toBe(0)
    }
    expect(project.run(['run', 'greet']).code).toBe(0)
  })

  it('may give one layer what another completes', () => {
    project = greeter()
    const result = project.run(['config', 'set', '--layer', 'local', 'runes.greet.run.timeout', '5'])
    expect(result.code, result.report).toBe(0)
    expect(project.run(['run', 'greet']).code).toBe(0)
  })
})

describe('permissions allow', () => {
  it('adds a very wide or misspelled permission, and warns about it', () => {
    project = greeter()
    const allowed = () => JSON.parse(readFileSync(path.join(project.dir, '.crunes/config.json'), 'utf8')).runes.greet.run.permissions.allow

    const wide = project.run(['permissions', 'allow', 'greet', 'shell.run:*'])
    expect(wide.code, wide.report).toBe(0)
    expect(wide.stderr).toContain('lets this rune run any command on this computer')

    const misspelled = project.run(['permissions', 'allow', 'greet', 'fs.raed:src/**'])
    expect(misspelled.code, misspelled.report).toBe(0)
    expect(misspelled.stderr).toContain('Did you mean "fs.read"?')

    const narrow = project.run(['permissions', 'allow', 'greet', 'fs.read:src/**'])
    expect(narrow.stderr).toBe('')
    expect(allowed()).toEqual(['shell.run:*', 'fs.raed:src/**', 'fs.read:src/**'])
  })
})

describe('template apply', () => {
  it('replaces an existing rune only when told to', () => {
    project = makeProject({
      '.crunes/config.json': { runes: { mine: { ...runeEntry('mine'), name: 'Mine' } }, templates: { fresh: { path: '.crunes/templates/fresh' } } },
      [runePath('mine')]: 'export async function run() { return "my own work" }',
      '.crunes/templates/fresh/src/index.rune.js': 'export async function run() { return "from the template" }',
    })
    const refused = project.run(['template', 'apply', 'fresh', '--as', 'mine'])
    expect(refused.code, refused.report).toBe(1)
    expect(refused.stderr).toContain('Already there')
    expect(project.run(['run', 'mine']).stdout).toContain('my own work')

    const replaced = project.run(['-y', 'template', 'apply', 'fresh', '--as', 'mine'])
    expect(replaced.code, replaced.report).toBe(0)
    expect(project.run(['run', 'mine']).stdout).toContain('from the template')
  })
})

describe('doctor', () => {
  it('prints no warning from Node itself', () => {
    project = greeter()
    const result = project.run(['doctor'])
    expect(result.stderr).not.toMatch(/DEP\d+|DeprecationWarning/)
  })

  it('reports misspelled permissions in doctor and on run stderr without breaking JSON stdout', () => {
    project = greeter()
    const cfgPath = path.join(project.dir, '.crunes/config.json')
    const cfg = JSON.parse(readFileSync(cfgPath, 'utf8'))
    cfg.runes.greet.run.permissions = { allow: ['fs.raed:src/**'] }
    project.write({ '.crunes/config.json': cfg })

    const doc = project.run(['doctor', '--format', 'json'])
    expect(doc.code, doc.report).toBe(0)
    const parsedDoc = JSON.parse(doc.stdout)
    expect(parsedDoc.warnings.some(w => w.includes('Did you mean "fs.read"?'))).toBe(true)

    const ran = project.run(['run', '--format', 'json', 'greet'])
    expect(ran.code, ran.report).toBe(0)
    expect(ran.stderr).toContain('Did you mean "fs.read"?')
    expect(() => JSON.parse(ran.stdout)).not.toThrow()
  })
})

describe('bare crunes and short aliases', () => {
  it('shows project runes and common commands on bare crunes, while --help keeps full help', () => {
    project = greeter()
    const bare = project.run([])
    expect(bare.code, bare.report).toBe(0)
    expect(bare.stdout).toContain('Runes here')
    expect(bare.stdout).toContain('greet')
    expect(bare.stdout).toContain('Common commands')

    const help = project.run(['--help'])
    expect(help.code, help.report).toBe(0)
    expect(help.stdout).toContain('Usage: crunes')
    expect(help.stdout).toContain('permissions|perms')

    const unknown = project.run(['definitely-not-a-command'])
    expect(unknown.code, unknown.report).toBe(2)
  })

  it('shows quickstart when run bare outside any project', () => {
    project = makeProject({})
    const bare = project.run([])
    expect(bare.code, bare.report).toBe(0)
    expect(bare.stdout).toContain('crunes init')
    expect(bare.stdout).toContain('recipes/first-rune')
  })

  it('supports consistent short aliases across levels (ls, perms, config ls, plugin ls)', () => {
    project = greeter()
    expect(project.run(['ls']).stdout).toContain('greet')
    expect(project.run(['perms', 'show', 'greet']).stdout).toContain('greet (run)')
    expect(project.run(['config', 'ls']).code).toBe(0)
    expect(project.run(['plugin', 'ls']).code).toBe(0)
  })
})

describe('multi-target package commands', () => {
  it('installs, disables, enables, and uninstalls multiple plugins in one command', () => {
    project = makeProject({
      '.crunes/config.json': { format: '1', runes: {} },
      'mkt/.crunes-package/marketplace.json': {
        format: '1', name: 'mkt',
        plugins: [
          { name: 'alpha', version: '1.0.0', source: './alpha' },
          { name: 'beta', version: '1.0.0', source: './beta' },
        ],
      },
      'mkt/alpha/.crunes-package/manifest.json': { format: '1', kind: 'plugin', runes: { a: { run: 'a.rune.js' } } },
      'mkt/alpha/a.rune.js': 'export const run = () => "a"',
      'mkt/beta/.crunes-package/manifest.json': { format: '1', kind: 'plugin', runes: { b: { run: 'b.rune.js' } } },
      'mkt/beta/b.rune.js': 'export const run = () => "b"',
    })

    expect(project.run(['-y', 'marketplace', 'add', './mkt']).code).toBe(0)
    const installed = project.run(['-y', 'plugin', 'install', 'mkt@alpha', 'mkt@beta'])
    expect(installed.code, installed.report).toBe(0)
    expect(project.run(['run', 'alpha:a']).stdout).toContain('a')
    expect(project.run(['run', 'beta:b']).stdout).toContain('b')

    expect(project.run(['plugin', 'disable', 'alpha', 'beta']).code).toBe(0)
    const cfgAfterDisable = JSON.parse(readFileSync(path.join(project.dir, '.crunes/config.json'), 'utf8'))
    expect(cfgAfterDisable.plugins).toEqual({ 'mkt@alpha': false, 'mkt@beta': false })

    expect(project.run(['plugin', 'enable', 'alpha', 'beta']).code).toBe(0)
    const cfgAfterEnable = JSON.parse(readFileSync(path.join(project.dir, '.crunes/config.json'), 'utf8'))
    expect(cfgAfterEnable.plugins).toEqual({ 'mkt@alpha': true, 'mkt@beta': true })

    expect(project.run(['-y', 'plugin', 'uninstall', 'alpha', 'beta']).code).toBe(0)
    expect(project.run(['plugin', 'list', '--format', 'json']).stdout.trim()).toBe('{}')
  })
})

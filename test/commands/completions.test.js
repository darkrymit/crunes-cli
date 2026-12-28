import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolveCompletions } from '../../src/cli/commands/completions.js'
import { buildProgram } from '../../src/cli/program.js'
import { getPackagesJsonPath } from '../../src/store/index.js'

const program = buildProgram()
const TOP = ['run','repl','docs','version','doctor','list','history','job','shell','cache','sqlite','config','permissions','init','types','create','add','plugin','library','template','marketplace','completions']

describe('resolveCompletions — top level', () => {
  it('returns all subcommands when only crunes typed', async () => {
    expect(await resolveCompletions(['crunes'], program)).toEqual(TOP)
  })

  it('returns all subcommands when completing second token', async () => {
    expect(await resolveCompletions(['crunes', ''], program)).toEqual(TOP)
  })

  it('filters subcommands by partial token', async () => {
    expect(await resolveCompletions(['crunes', 'r'], program)).toEqual(['run', 'repl'])
  })
})

describe('resolveCompletions — rune key commands', () => {
  let dir

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crunes-test-'))
    fs.mkdirSync(path.join(dir, '.crunes'), { recursive: true })
    fs.writeFileSync(
      path.join(dir, '.crunes', 'config.json'),
      JSON.stringify({ runes: { release: { run: 'git' }, 'pkg-info': { run: 'git' } } }),
    )
  })

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  it('completes rune keys for run', async () => {
    const result = await resolveCompletions(['crunes', 'run', ''], program, { cwd: dir })
    expect(result).toContain('release')
    expect(result).toContain('pkg-info')
  })

  it('returns empty when config missing', async () => {
    expect(await resolveCompletions(['crunes', 'run', ''], program, { cwd: os.tmpdir() })).toEqual([])
  })
})

describe('resolveCompletions — plugin subcommands', () => {
  // In the store the shared test setup makes, never the developer's own.
  beforeEach(() => fs.writeFileSync(getPackagesJsonPath(), JSON.stringify({ plugins: { '_local@my-plugin': {} } })))
  afterEach(() => fs.rmSync(getPackagesJsonPath()))

  it('returns plugin subcommands', async () => {
    expect(await resolveCompletions(['crunes', 'plugin', ''], program)).toEqual(
      ['install', 'uninstall', 'list', 'update', 'trust', 'enable', 'disable', 'create']
    )
  })

  it('returns installed plugin names for uninstall', async () => {
    const result = await resolveCompletions(['crunes', 'plugin', 'uninstall', ''], program)
    expect(result).toContain('_local@my-plugin')
  })

  it('returns installed plugin names for enable', async () => {
    expect(await resolveCompletions(['crunes', 'plugin', 'enable', ''], program)).toContain('_local@my-plugin')
  })
})

describe('resolveCompletions — other subcommands', () => {
  it('completes template subcommands', async () => {
    expect(await resolveCompletions(['crunes', 'template', ''], program)).toEqual(['list', 'apply', 'create'])
  })

  it('completes marketplace subcommands', async () => {
    expect(await resolveCompletions(['crunes', 'marketplace', ''], program)).toEqual(
      ['add', 'remove', 'list', 'search', 'update', 'browse']
    )
  })

  it('completes completions subcommands', async () => {
    expect(await resolveCompletions(['crunes', 'completions', ''], program)).toEqual(
      ['bash', 'zsh', 'fish', 'powershell', 'install']
    )
  })

  it('completes --format value for run', async () => {
    expect(await resolveCompletions(['crunes', 'run', '--format', ''], program)).toEqual(['text', 'json', 'jsonl'])
  })

  it('completes --format value for create (tree, markdown)', async () => {
    expect(await resolveCompletions(['crunes', 'create', '--format', ''], program)).toEqual(['tree', 'markdown'])
  })

  it('completes a partially-typed global flag', async () => {
    expect(await resolveCompletions(['crunes', 'run', '--plain'], program)).toEqual(['--plain'])
  })
})

describe('resolveCompletions — docs subcommands', () => {
  it('completes docs subcommands ', async () => {
    expect(await resolveCompletions(['crunes', 'docs', ''], program)).toEqual([
      'list', 'read', 'search', 'utils', 'library', 'globals', 'exports', 'rune',
    ])
  })
})

describe('resolveCompletions — --cwd flag', () => {
  let dir

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crunes-test-'))
    fs.mkdirSync(path.join(dir, '.crunes'), { recursive: true })
    fs.writeFileSync(
      path.join(dir, '.crunes', 'config.json'),
      JSON.stringify({ runes: { mykey: { run: 'git' } } }),
    )
  })

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  it('resolves rune keys from --cwd path', async () => {
    const result = await resolveCompletions(['crunes', '--cwd', dir, 'run', ''], program)
    expect(result).toContain('mykey')
  })

  it('completes --layer choices, permissions rune keys, and variadic plugin names', async () => {
    expect(await resolveCompletions(['crunes', 'permissions', 'allow', '--layer', ''], program))
      .toEqual(['global', 'project', 'local'])
    expect(await resolveCompletions(['crunes', 'perms', 'show', ''], program, { cwd: dir }))
      .toContain('mykey')
  })
})

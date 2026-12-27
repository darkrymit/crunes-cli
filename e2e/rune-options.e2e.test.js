import { afterEach, describe, expect, it } from 'vitest'
import { makeProject, runeEntry, runePath } from './helpers.js'

let project
afterEach(() => project?.cleanup())

const SHOW = `export async function run(args) { const { $raw, ...rest } = args; return JSON.stringify(rest) }`
const app = (args, { run = SHOW, allow = [], vars } = {}) => makeProject({
  '.crunes/config.json': { runes: { app: { ...runeEntry('app', allow), ...(vars && { vars }) } } },
  [runePath('app')]: `${args}\n${run}`,
})
const given = (...args) => {
  const result = project.run(['run', 'app', ...args])
  expect(result.code, result.report).toBe(0)
  return JSON.parse(result.stdout)
}

describe('an option reaches a rune under one name', () => {
  it('in camel case, whichever way it is given', () => {
    project = app(`export const args = b => b.option('-n, --dry-run', 'Try').option('-m, --max-items <number>', 'Most', 5)`)
    const none = { _: [], $rest: [], $command: '', $commands: [], maxItems: 5 }
    expect(given()).toEqual(none)
    expect(given('--dry-run')).toEqual({ ...none, dryRun: true })
    expect(given('-n', '-m', '7')).toEqual({ ...none, dryRun: true, maxItems: 7 })
  })

  it('also in a rune without args()', () => {
    project = app('')
    expect(given('--dry-run', '--log-level', 'x')).toEqual({ _: [], dryRun: true, logLevel: 'x' })
  })

  it('and --no-docker turns docker off, which is on otherwise', () => {
    project = app(`export const args = b => b.option('--no-docker', 'Leave Docker alone', false)`)
    expect(given()).toMatchObject({ docker: true })
    const off = given('--no-docker')
    expect(off).toMatchObject({ docker: false })
    expect(off).not.toHaveProperty('noDocker')
    expect(project.run(['run', 'app', '--help']).stdout).not.toContain('default: false')
  })

  it('and a mistyped one is named as it was typed', () => {
    project = app(`export const args = b => b.option('--dry-run', 'Try')`)
    const result = project.run(['run', 'app', '--dry-rnu'])
    expect(result.code, result.report).toBe(2)
    expect(result.stdout).toContain('Unknown option: --dry-rnu\n')
  })

  it('also in a script, and --no-docker reaches a mapped program', () => {
    project = makeProject({
      '.crunes/config.json': { runes: {
        script: { run: './show.mjs', args: { options: [{ flags: '-d, --dry-run' }, { flags: '--no-docker' }] } },
        mapped: { run: { command: './argv.mjs', pass: 'mapped' }, args: { options: [{ flags: '--no-docker' }, { flags: '--dry-run' }] } },
      } },
      'show.mjs': `console.log(process.env.CRUNES_ARGS)`,
      'argv.mjs': `console.log(JSON.stringify(process.argv.slice(2)))`,
    })
    const script = JSON.parse(project.run(['run', 'script', '-d', '--no-docker']).stdout)
    expect(script).toMatchObject({ dryRun: true, docker: false })
    expect(Object.keys(script)).not.toEqual(expect.arrayContaining(['d']))
    expect(Object.keys(script).filter(k => k.includes('-'))).toEqual([])
    expect(JSON.parse(project.run(['run', 'mapped']).stdout)).toEqual([])
    expect(JSON.parse(project.run(['run', 'mapped', '--no-docker', '--dry-run']).stdout)).toEqual(['--no-docker', '--dry-run'])
  })
})

describe('a command the rune does not have', () => {
  const COMMANDS = `export const args = b => {
  b.command('status', 'How it is').command('remote', 'Remotes', c => c.command('add', 'Add one'))
  if (vars.read('sql', false)) b.command('sql', 'Query')
  return b
}`
  const withVars = `import { vars } from '@utils'\n${COMMANDS}`

  it('stops with status 2 and names those it has', () => {
    project = app(withVars)
    const result = project.run(['run', 'app', 'statsu'])
    expect(result.code, result.report).toBe(2)
    expect(result.stdout).toContain('statsu')
    expect(result.stdout).toMatch(/status +How it is/)
    expect(result.stdout).not.toContain('$command')
    const below = project.run(['run', 'app', 'remote', 'ad'])
    expect(below.code, below.report).toBe(2)
    expect(below.stdout).toMatch(/remote add +Add one/)
  })

  it('counts a hidden one, and not one that a var shows', () => {
    project = app(withVars)
    expect(project.run(['run', 'app', 'sql']).code).toBe(2)
    project.cleanup()
    project = app(withVars, { vars: { sql: true } })
    expect(given('sql')).toMatchObject({ $command: 'sql' })
  })

  it('leaves a call without a command, declared text and --help alone', () => {
    project = app(withVars)
    expect(given()).toMatchObject({ $command: '' })
    expect(project.run(['run', 'app', '--help', 'status']).code).toBe(0)
    // The help could only pretend that there is such a command.
    expect(project.run(['run', 'app', 'nope', '--help']).code).toBe(2)
    project.cleanup()
    project = app(`export const args = b => b.positional('[query...]', 'SQL').command('tables', 'List')`)
    expect(given('select', '1')).toMatchObject({ query: ['select', '1'] })
  })

  it('stops a script too', () => {
    project = makeProject({
      '.crunes/config.json': { runes: { s: { run: './s.mjs', args: { commands: [{ name: 'up', description: 'Start' }] } } } },
      's.mjs': `console.log('RAN')`,
    })
    const result = project.run(['run', 's', 'down'])
    expect(result.code, result.report).toBe(2)
    expect(result.stdout).not.toContain('RAN')
    expect(project.run(['run', 's']).stdout).toContain('RAN')
  })
})

describe('the help', () => {
  it('always shows what args() returns now, and nothing is saved', () => {
    project = app(`import { env, fs } from '@utils'
import { extra } from './extra.js'
export async function args(b) {
  if (await env.read('APP_SQL', '')) b.command('sql', 'Query')
  if (await fs.exists('admin.txt')) b.command('admin', 'Manage')
  return extra(b)
}`, { allow: ['env.read:APP_SQL', 'fs.read:**', 'fs.exists:**'] })
    project.write({ '.crunes/runes/app/src/extra.js': `export const extra = b => b.command('one', 'First')` })
    const help = (env = {}) => project.run(['docs', 'rune', 'app'], { env }).stdout
    expect(help()).toContain('one')
    expect(help()).not.toContain('sql')
    expect(help({ APP_SQL: '1' })).toContain('sql')
    expect(help()).not.toContain('sql')
    project.write({ 'admin.txt': '', '.crunes/runes/app/src/extra.js': `export const extra = b => b.command('two', 'Second')` })
    expect(help()).toMatch(/admin[^]*two/)
    expect(project.run(['run', 'app']).code).toBe(0)
    expect(project.exists('.crunes/schemas')).toBe(false)
    expect(project.run(['schema', 'list']).code).toBe(2)
  })
})

describe('extra positional arguments', () => {
  it('stops with status 2 when a rune declares no or fewer positionals, while allowing variadic and no-args runes', () => {
    project = makeProject({
      '.crunes/config.json': {
        runes: {
          hello: runeEntry('hello'),
          add: runeEntry('add'),
          many: runeEntry('many'),
          raw: runeEntry('raw'),
        },
      },
      [runePath('hello')]: `export const args = b => b.option('--loud', 'Shout', false)\nexport const run = () => 'hi'`,
      [runePath('add')]: `export const args = b => b.positional('<title>', 'Title')\nexport const run = a => a.title`,
      [runePath('many')]: `export const args = b => b.positional('<items...>', 'Items')\nexport const run = a => a.items.join(',')`,
      [runePath('raw')]: `export const run = a => a._.join(',')`,
    })

    const extraNone = project.run(['run', 'hello', 'extra', 'words'])
    expect(extraNone.code, extraNone.report).toBe(2)
    expect(extraNone.stdout + extraNone.stderr).toContain('Unexpected arguments: extra words')

    const helpStillWorks = project.run(['run', 'hello', 'extra', '--help'])
    expect(helpStillWorks.code, helpStillWorks.report).toBe(0)

    const tooMany = project.run(['run', 'add', 'one', 'two'])
    expect(tooMany.code, tooMany.report).toBe(2)
    expect(tooMany.stdout + tooMany.stderr).toContain('Too many arguments: two')

    const okOne = project.run(['run', 'add', 'one'])
    expect(okOne.code, okOne.report).toBe(0)
    expect(okOne.stdout).toContain('one')

    const okMany = project.run(['run', 'many', 'a', 'b', 'c'])
    expect(okMany.code, okMany.report).toBe(0)
    expect(okMany.stdout).toContain('a,b,c')

    const okRaw = project.run(['run', 'raw', 'a', 'b'])
    expect(okRaw.code, okRaw.report).toBe(0)
    expect(okRaw.stdout).toContain('a,b')
  })
})

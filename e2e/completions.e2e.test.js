import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CRUNES_BIN, makeProject, runeEntry, runePath } from './helpers.js'

let project
afterEach(() => project?.cleanup())

/** What each shell's installed hook starts when Tab is pressed at the end of `words`. */
const SHELLS = {
  bash: words => ({
    args: ['bash', 'crunes', words.at(-1), words.at(-2) ?? ''],
    env: { COMP_LINE: words.join(' '), COMP_POINT: String(words.join(' ').length) },
  }),
  zsh: words => ({ args: ['zsh', ...words] }),
  fish: words => ({ args: ['fish', ...words] }),
  powershell: words => ({
    args: ['powershell'],
    env: { CRUNES_COMP_LINE: words.join(' '), CRUNES_COMP_POINT: String(words.join(' ').length) },
  }),
}
const tab = (shell, ...words) => {
  const { args, env } = SHELLS[shell](['crunes', ...words])
  const result = project.run(['completions', ...args], { env, plain: false })
  expect(result.code, result.report).toBe(0)
  expect(result.stderr, result.report).toBe('')
  return result.stdout.split('\n').filter(Boolean)
}

const RUNE = `import { env, vars } from '@utils'
export async function args(b) {
  console.log('noise')
  b.option('-v, --verbose', 'More').option('--log-level <level>', 'Level')
    .command('status', 'How it is', c => c.option('--short', 'Less'))
    .command('remote', 'Remotes', c => c.command('add', 'Add').command('remove', 'Remove'))
  if (vars.read('sql', false)) b.command('sql', 'Query')
  if (await env.read('APP_ADMIN', '')) b.command('admin', 'Manage')
  return b
}
export async function run() { return 'RAN' }`

const makeApp = () => {
  project = makeProject({
    '.crunes/config.json': {
      runes: {
        app: runeEntry('app', ['env.read:APP_ADMIN']),
        full: { ...runeEntry('app', ['env.read:APP_ADMIN']), vars: { sql: true } },
        script: { run: './s.mjs', args: {
          options: [{ flags: '--format <f>', choices: ['json', 'text'] }],
          positionals: [{ spec: '<where>', choices: ['dev', 'prod'] }],
        } },
        slow: runeEntry('slow'),
        later: runeEntry('later'),
        broken: runeEntry('broken'),
        talk: { repl: { command: './.crunes/runes/talk/src/index.rune.js' }, run: './s.mjs' },
      },
      plugins: { 'mkt@kit': true },
    },
    's.mjs': '',
    [runePath('app')]: RUNE,
    [runePath('slow')]: `export function args(b) { while (true) {} }\nexport async function run() {}`,
    [runePath('later')]: `export async function args(b) { await null; while (true) {} }\nexport async function run() {}`,
    [runePath('broken')]: `export function args(b) { throw new Error('no') }\nexport async function run() {}`,
    [runePath('talk')]: `export const argsRepl = b => b.option('--deep', 'Deep')\nexport const inputRepl = async () => null`,
    'kit/.crunes-package/manifest.json': { format: '1', kind: 'plugin', name: 'kit', version: '1.0.0', runes: { tool: { run: 'tool.rune.js' } } },
    'kit/tool.rune.js': `export const args = b => b.command('build', 'Build')\nexport async function run() {}`,
  })
  project.writeStore({
    'packages.json': { format: '1', plugins: { 'mkt@kit': { path: path.join(project.dir, 'kit'), version: '1.0.0' } }, libraries: {} },
    'config.json': { runes: { everywhere: { run: 'node' } } },
  })
}

describe.each(Object.keys(SHELLS))('Tab in %s', shell => {
  it('offers the commands and options of a rune, for what is in force now', () => {
    makeApp()
    expect(tab(shell, 'run', 'app', '')).toEqual(['status', 'remote'])
    expect(tab(shell, 'run', 'full', '')).toEqual(['status', 'remote', 'sql'])
    expect(tab(shell, 'run', 'app', 'remote', 'a')).toEqual(['add'])
    expect(tab(shell, 'run', 'app', '--')).toEqual(['--verbose', '--log-level', '--help'])
    expect(tab(shell, 'run', 'app', '--verbose', 'status', '--s')).toEqual(['--short'])
    expect(tab(shell, 'run', 'app', '--help', 'st')).toEqual(['status'])
  })
})

describe('Tab', () => {
  it('finds runes of the project, of plugins and of the global config', () => {
    makeApp()
    for (const command of [['run'], ['repl'], ['docs', 'rune']]) {
      expect(tab('zsh', ...command, '')).toEqual(expect.arrayContaining(['app', 'kit:tool', 'everywhere']))
    }
    expect(tab('zsh', 'run', 'kit:tool', '')).toEqual(['build'])
    expect(tab('zsh', 'run', 'tool', '')).toEqual(['build'])
    expect(tab('zsh', 'run', 'project:app', 'st')).toEqual(['status'])
    // bash replaces only what follows the last colon.
    expect(tab('bash', 'run', 'kit:t')).toEqual(['tool'])
  })

  it('offers the allowed values of an option and of an argument', () => {
    makeApp()
    expect(tab('zsh', 'run', 'script', '--format', '')).toEqual(['json', 'text'])
    expect(tab('zsh', 'run', 'script', '--format=t')).toEqual(['--format=text'])
    expect(tab('bash', 'run', 'script', '--format=t')).toEqual(['text'])
    expect(tab('zsh', 'run', 'script', '')).toEqual(['dev', 'prod'])
    expect(tab('zsh', 'run', 'script', 'dev', '')).toEqual([])
    // Free text is not a choice, so nothing is offered, and no command either.
    expect(tab('zsh', 'run', 'app', '--log-level', '')).toEqual([])
  })

  it('knows the REPL options, and only the commands for docs rune', () => {
    makeApp()
    expect(tab('zsh', 'repl', 'talk', '--d')).toEqual(['--deep'])
    expect(tab('zsh', 'docs', 'rune', 'app.')).toEqual(['app.status', 'app.remote', 'app.remote.add', 'app.remote.remove'])
    expect(tab('zsh', 'docs', 'rune', 'talk', 'app.remote.a')).toEqual(['app.remote.add'])
  })

  it('goes down into the documentation', () => {
    makeApp()
    expect(tab('zsh', 'docs', 'read', 'u')).toEqual(['utils/'])
    expect(tab('zsh', 'docs', 'read', 'recipes/', 'utils/sq')).toEqual(['utils/sqlite'])
    expect(tab('zsh', 'docs', 'read', 'utils/fs#sta')).toEqual(['utils/fs#stat'])
    expect(tab('zsh', 'docs', 'read', 'fs.sta')).toEqual(['fs.stat'])
    expect(tab('zsh', 'docs', 'utils', 'fs.sta')).toEqual(['fs.stat'])
    expect(tab('zsh', 'docs', 'globals', 'we')).toEqual(['web'])
  })

  it('works after the & that PowerShell may start a program with', () => {
    makeApp()
    const line = '& crunes run app st'
    const result = project.run(['completions', 'powershell'], { env: { CRUNES_COMP_LINE: line, CRUNES_COMP_POINT: String(line.length) }, plain: false })
    expect(result.stdout.trim(), result.report).toBe('status')
  })

  it('finds the rune behind flags of crunes and in another folder', () => {
    makeApp()
    expect(tab('zsh', 'run', '--format', 'json', '-s', 'a', 'app', 's')).toEqual(['status'])
    const away = project.run(['completions', 'zsh', 'crunes', '--cwd', project.dir, 'run', 'app', 's'], { cwd: path.dirname(project.dir), plain: false })
    expect(away.stdout.trim(), away.report).toBe('status')
  })

  it('and the help know a rune that imports an npm package', () => {
    const module = `import { NAME } from 'tiny'
export const args = b => b.command(NAME, 'From a package')
export const argsRepl = b => b.option('--' + NAME, 'From a package')
export const inputRepl = async () => null
export const run = async args => args.$command`
    const entry = { ...runeEntry('app', ['module:tiny']), repl: { command: runePath('app'), permissions: { allow: ['module:tiny'] } } }
    project = makeProject({
      '.crunes/config.json': { runes: { app: entry } },
      [runePath('app')]: module,
      '.crunes/node_modules/tiny/package.json': { name: 'tiny', version: '1.0.0', type: 'module', main: 'index.js' },
      '.crunes/node_modules/tiny/index.js': `export const NAME = 'packed'`,
    })
    const ran = project.run(['run', 'app', 'packed'])
    expect(ran.stdout.trim(), ran.report).toBe('packed')
    const help = project.run(['docs', 'rune', 'app'])
    expect(help.stdout, help.report).toContain('packed')
    expect(help.stderr).toBe('')
    expect(tab('zsh', 'run', 'app', '')).toEqual(['packed'])
    expect(tab('zsh', 'repl', 'app', '--p')).toEqual(['--packed'])
  })

  it('stays quiet when args() fails or takes too long, or the rune is unknown', () => {
    makeApp()
    expect(tab('zsh', 'run', 'broken', '')).toEqual([])
    expect(tab('zsh', 'run', 'nowhere', '')).toEqual([])
    for (const endless of ['slow', 'later']) {
      const began = performance.now()
      expect(tab('zsh', 'run', endless, '')).toEqual([])
      expect(performance.now() - began).toBeLessThan(5000)
    }
  })

  it('works in a real bash with the installed hook', ctx => {
    if (spawnSync('bash', ['--version']).status !== 0) ctx.skip()
    makeApp()
    const bin = path.join(project.dir, 'crunes')
    writeFileSync(bin, `#!/bin/bash\nexec "${process.execPath.replaceAll('\\', '/')}" "${CRUNES_BIN.replaceAll('\\', '/')}" "$@"\n`, { mode: 0o755 })
    const profile = project.run(['completions', 'install', 'bash'], { plain: false })
    expect(profile.code, profile.report).toBe(0)
    const script = `PATH="$PWD:$PATH"; source "$HOME/.bashrc"
COMP_LINE='crunes run app st'; COMP_POINT=17; export COMP_LINE COMP_POINT
hook=$(complete -p crunes); hook=\${hook#*-C \\'}; hook=\${hook%\\'*}
$hook crunes st app`
    const result = spawnSync('bash', ['-c', script], { cwd: project.dir, encoding: 'utf8', env: project.env })
    expect(result.stdout.trim(), result.stderr).toBe('status')
  })
})

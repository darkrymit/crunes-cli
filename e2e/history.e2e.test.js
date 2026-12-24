import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CRUNES_BIN, makeProject, runeEntry, runePath } from './helpers.js'

let project
afterEach(() => project?.cleanup())

const store = () => path.join(project.dir, '../store')
const folder = () => path.join(store(), 'history')
const files = () => (existsSync(folder()) ? readdirSync(folder()) : [])
const raw = () => files().map(f => readFileSync(path.join(folder(), f), 'utf8')).join('')
const history = (...args) => {
  const result = project.run(['history', 'list', '--format', 'json', ...args])
  expect(result.code, result.report).toBe(0)
  return JSON.parse(result.stdout)
}
const env = () => ({ ...process.env, CRUNES_STORE: store(), HOME: path.join(project.dir, '../home'), USERPROFILE: path.join(project.dir, '../home'), CI: '' })
/** A run that is not waited for. */
const begin = args => spawn(process.execPath, [CRUNES_BIN, '-p', ...args], { cwd: project.dir, env: env(), windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] })
const ended = child => new Promise(resolve => child.on('close', resolve))
async function until(check, what) {
  for (let i = 0; i < 200; i++) { const got = check(); if (got) return got; await new Promise(r => setTimeout(r, 50)) }
  throw new Error(`waited too long for ${what}`)
}

function runes(sources, { allow = {}, more = {}, files: extra = {} } = {}) {
  project = makeProject({
    '.crunes/config.json': { runes: { ...Object.fromEntries(Object.keys(sources).map(k => [k, runeEntry(k, allow[k])])), ...more } },
    ...Object.fromEntries(Object.entries(sources).map(([k, s]) => [runePath(k), s])),
    ...extra,
  })
}

const OK = 'export async function run() { return "fine" }'
const WAIT = 'export async function run() { await new Promise(r => setTimeout(r, 60_000)) }'

describe('what a run leaves behind', () => {
  it('is what ran, where, for how long and how it ended', () => {
    runes({
      ok: OK,
      broken: 'export async function run() { throw new Error("no luck") }',
      denied: `import { fs } from '@utils'\nexport async function run() { await fs.write('secret-place/x', '') }`,
      check: `import { section } from '@utils'\nexport async function run() { return section.create('c', { type: 'problems', items: [{ severity: 'error', message: 'x' }] }) }`,
    })
    for (const key of ['ok', 'broken', 'denied', 'check']) project.run(['run', key])

    const [check, denied, broken, ok] = history()
    expect(ok).toMatchObject({ rune: 'ok', state: 'done', exit: 0 })
    expect(path.resolve(ok.cwd)).toBe(path.resolve(project.dir))
    expect(ok.ms).toBeGreaterThan(20)
    expect(ok.code).toBeUndefined()
    expect(broken).toMatchObject({ exit: 1, code: 'RUN_FAILED' })
    expect(denied).toMatchObject({ exit: 77, code: 'PERMISSION_DENIED', denied: 'fs.write' })
    expect(check).toMatchObject({ exit: 1, code: 'PROBLEMS' })
  })

  it('holds no arguments, values, messages, output or paths', () => {
    runes({
      leaky: `import { fs, vars } from '@utils'
export async function run(args) { console.log('SECRET-log'); const v = await vars.read('token'); if (args._?.length) throw new Error('SECRET-error ' + v); return 'SECRET-output' }`,
      denied: `import { fs } from '@utils'\nexport async function run() { await fs.read('SECRET-file') }`,
    }, { more: {} })
    const file = path.join(project.dir, '.crunes/config.json')
    const config = JSON.parse(readFileSync(file, 'utf8'))
    config.runes.leaky.vars = { token: 'SECRET-var' }
    writeFileSync(file, JSON.stringify(config))
    project.run(['run', 'leaky'])
    project.run(['run', 'leaky', 'SECRET-argument'], { env: { MY_TOKEN: 'SECRET-env' } })
    project.run(['run', 'denied'])
    project.run(['run', 'SECRET-typed-as-a-rune'])

    expect(files()).toHaveLength(3)
    expect(raw()).not.toContain('SECRET')
  })

  it('counts the runes a rune calls in its own entry', () => {
    runes({
      top: `import { rune } from '@utils'\nexport async function run() { await rune.exec('mid'); await rune.exec('fails'); await rune.exec('finds'); await rune.exec('script'); return 'x' }`,
      mid: `import { rune } from '@utils'\nexport async function run() { await rune.exec('leaf'); return 'x' }`,
      leaf: OK,
      fails: 'export async function run() { throw new Error("no") }',
      finds: `import { section } from '@utils'\nexport async function run() { return section.create('c', { type: 'problems', items: [{ severity: 'error', message: 'x' }] }) }`,
    }, {
      allow: { top: ['rune.run:*'], mid: ['rune.run:*'] },
      more: { script: { run: { command: './script.mjs' } } },
      files: { 'script.mjs': 'process.exitCode = 3' },
    })
    expect(project.run(['run', 'top']).code).toBe(0)

    const entries = history()
    expect(entries.map(e => e.rune)).toEqual(['top'])
    expect(entries[0].calls.map(c => [c.rune, c.exit, c.code])).toEqual([
      ['mid', 0, undefined], ['leaf', 0, undefined], ['fails', 1, 'RUN_FAILED'], ['finds', 1, 'PROBLEMS'], ['script', 3, undefined],
    ])

    const shown = project.run(['history', 'show', String(entries[0].pid)])
    expect(shown.code, shown.report).toBe(0)
    for (const text of ['top', 'leaf', 'script', 'exit 3']) expect(shown.stdout).toContain(text)
    // It has a file of its own, found by its name.
    expect(history('script')).toMatchObject([{ rune: 'script', exit: 3, parent: entries[0].pid }])
  })
})

describe('what a run waited for', () => {
  const node = code => `node -e "${code}"`
  const only = async (key, args = []) => { await ended(begin(['run', key, ...args])); return history()[0] }

  it('is the programs it started, without their arguments, and when', async () => {
    runes({ r: `import { shell } from '@utils'
export async function run() {
  await Promise.all([shell.exec(${JSON.stringify(node('setTimeout(()=>{},700)//SECRET-argument'))}), shell.exec(${JSON.stringify(node('setTimeout(()=>{},700)'))})])
  await shell.exec(${JSON.stringify(`cd . && ${node('process.exit(3)')}`)}, { throw: false })
  await shell.exec(${JSON.stringify(`${node('console.log(1)')} | ${node('process.stdin.resume()')}`)}, { env: { TOKEN: 'SECRET-env' } })
}` }, { allow: { r: ['shell.run:node *'] } })
    const run = await only('r')
    expect(run.calls.map(c => [c.run, c.exit])).toEqual([['node', 0], ['node', 0], ['node', 3], ['node + node', 0]])
    const [a, b, c] = run.calls
    for (const call of [a, b]) expect(call.ms).toBeGreaterThanOrEqual(690)
    // Side by side, then one after them.
    expect(Math.abs(a.from - b.from)).toBeLessThan(300)
    expect(c.from).toBeGreaterThanOrEqual(a.from + 690)
    expect(run.startMs).toBeGreaterThan(0)
    expect(run.startMs).toBeLessThanOrEqual(a.from)
    expect(c.from + c.ms).toBeLessThanOrEqual(run.ms + 1)
    expect(raw()).not.toContain('SECRET')

    const shown = project.run(['history', 'show', String(run.pid)])
    for (const text of ['starting crunes', 'node + node', 'exit 3', 'Started after']) expect(shown.stdout).toContain(text)
  })

  it('is the hosts it asked, without path, query or credentials', async () => {
    const server = http.createServer((q, r) => { r.statusCode = q.url.startsWith('/no') ? 404 : 200; setTimeout(() => r.end('SECRET-answer'), 200) }).listen(0, '127.0.0.1')
    await new Promise(resolve => server.once('listening', resolve))
    const host = `127.0.0.1:${server.address().port}`
    runes({ r: `export async function run() {
  await (await fetch('http://${host}/SECRET-path?key=SECRET-query', { headers: { authorization: 'SECRET-header' } })).text()
  await fetch('http://${host}/no')
  await fetch('http://127.0.0.1:9/').catch(() => {})
  await fetch('http://denied.example/SECRET', { method: 'POST' }).catch(() => {})
}` }, { allow: { r: ['http.fetch:GET::**'] } })
    const run = await only('r')
    server.close()
    expect(run.calls.map(c => [c.http, c.status, c.code])).toEqual([
      [host, 200, undefined], [host, 404, undefined], ['127.0.0.1:9', undefined, expect.any(String)], ['denied.example', undefined, 'PERMISSION_DENIED'],
    ])
    expect(run.calls[0].ms).toBeGreaterThanOrEqual(190)
    expect(raw()).not.toContain('SECRET')
  })

  it('is how often it used files, in total and without names', async () => {
    runes({ r: `import { fs, json } from '@utils'
export async function run() { await Promise.all(['a', 'b', 'c'].map(n => fs.write('SECRET-' + n + '.json', '{}'))); await json.read('SECRET-a.json'); await fs.exists('SECRET-x') }` }, { allow: { r: ['fs.read:**', 'fs.write:**'] } })
    const run = await only('r')
    expect(run.files.n).toBe(5)
    expect(run.files.ms).toBeLessThanOrEqual(run.ms)
    expect(run.calls).toBeUndefined()
    expect(raw()).not.toContain('SECRET')
    expect(project.run(['history', 'show', String(run.pid)]).stdout).toContain('5 accesses')
  })

  it('names what a run was stuck on when its time was up', async () => {
    runes({ r: `import { shell } from '@utils'\nexport async function run() { await shell.exec(${JSON.stringify(node('setTimeout(()=>{},20000)'))}) }` }, { allow: { r: ['shell.run:node *'] } })
    const file = path.join(project.dir, '.crunes/config.json')
    const config = JSON.parse(readFileSync(file, 'utf8'))
    config.runes.r.run.timeout = 1
    writeFileSync(file, JSON.stringify(config))
    const run = await only('r')
    expect(run).toMatchObject({ exit: 124, code: 'TIMEOUT', limitMs: 1000, calls: [{ run: 'node', code: 'CUT_OFF' }] })
    expect(run.calls[0].exit).toBeUndefined()
    expect(run.calls[0].ms).toBeGreaterThan(700)
    const shown = project.run(['history', 'show', String(run.pid)]).stdout
    expect(shown).toContain('timed out after 1.0 s')
    expect(shown).toContain('node\tcut off\t')
  })
})

describe('what a run was asked to do', () => {
  const ARGS = `import { rune } from '@utils'
export function args(b) {
  return b.option('-a, --all', 'All').option('--token <value>', 'A token')
    .command('search', 'Find', c => c.positional('<text>', 'Text').option('--deep', 'Deeper')).command('list', 'List')
}
export async function run(args) { return 'ran' }`

  it('is the commands and options its rune declares, never their values', () => {
    runes({ r: ARGS })
    const use = (...args) => { project.run(['run', 'r', ...args]); return history()[0].use }
    expect(use()).toBeUndefined()
    expect(use('-a')).toEqual(['--all'])
    expect(use('--token', 'SECRET-value', '--all')).toEqual(['--token', '--all'])
    expect(use('--token=SECRET-value')).toEqual(['--token'])
    expect(use('search', 'SECRET-text', '--deep')).toEqual(['search', '--deep'])
    // Refused by crunes, and typed by mistake: it is not a name the rune knows.
    expect(use('--SECRET-option', 'x')).toBeUndefined()
    expect(use('list', '--', '--all', 'SECRET')).toEqual(['list'])
    expect(raw()).not.toContain('SECRET')
    expect(project.run(['history', 'list']).stdout).toContain('r search --deep\t')
  })

  it('is kept for scripts with a schema and for called runes', () => {
    runes({ top: `import { rune } from '@utils'\nexport async function run() { await rune.exec('r', ['search', 'SECRET', '--deep']) }`, r: ARGS }, {
      allow: { top: ['rune.run:*'] },
      more: { s: { run: { command: './script.mjs' }, args: { options: [{ flags: '--force' }, { flags: '--key <value>' }] } } },
      files: { 'script.mjs': '' },
    })
    expect(project.run(['run', 's', '--force', '--key', 'SECRET']).code).toBe(0)
    expect(history()[0].use).toEqual(['--force', '--key'])
    project.run(['run', 'top'])
    expect(history()[0].calls).toMatchObject([{ rune: 'r', use: ['search', '--deep'] }])
    expect(raw()).not.toContain('SECRET')
  })
})

describe('what called runes ran', () => {
  it('is shown under the rune that ran it', async () => {
    const waits = ms => JSON.stringify(`node -e "setTimeout(()=>{},${ms})"`)
    runes({
      top: `import { rune, shell } from '@utils'\nexport async function run() { await Promise.all([rune.exec('one'), rune.exec('two')]); await shell.exec(${waits(1)}) }`,
      one: `import { rune, shell } from '@utils'\nexport async function run() { await shell.exec(${waits(300)}); await rune.exec('leaf') }`,
      two: `import { shell } from '@utils'\nexport async function run() { await shell.exec(${waits(100)}); await shell.exec(${waits(100)}) }`,
      leaf: `import { shell } from '@utils'\nexport async function run() { await shell.exec(${waits(1)}) }`,
    }, { allow: { top: ['rune.run:*', 'shell.run:node *'], one: ['rune.run:*', 'shell.run:node *'], two: ['shell.run:node *'], leaf: ['shell.run:node *'] } })
    expect(project.run(['run', 'top']).code).toBe(0)
    const rows = project.run(['history', 'show', String(history()[0].pid)]).stdout.split('\n').filter(l => l.includes('\tok\t')).map(l => l.split('\t')[0])
    expect(rows).toEqual(['one (rune)', '  node', '  leaf (rune)', '    node', 'two (rune)', '  node', '  node', 'node'])
  })
})

describe('runs that have not ended', () => {
  it('are running, and never finished once they were killed', async () => {
    runes({ slow: WAIT })
    const child = begin(['run', 'slow'])
    const closed = ended(child)
    await until(() => files().length === 1 && raw().endsWith('\n'), 'the start of the run')
    expect(history()).toMatchObject([{ rune: 'slow', state: 'running' }])
    expect(history('--failed')).toEqual([])
    child.kill('SIGKILL')
    await closed
    const [dead] = history('--failed')
    expect(dead).toMatchObject({ rune: 'slow', state: 'unfinished' })
    const shown = project.run(['history', 'show', String(dead.pid)]).stdout
    expect(shown).toMatch(/Result +never finished\n/)
    expect(shown).toMatch(/Time +unknown\n/)
  })

  it('a background job outlives the rune that started it', async () => {
    runes({
      starter: `import { rune } from '@utils'\nexport async function run() { await rune.job.start('daemon'); return 'started' }`,
      daemon: 'export async function run() { await new Promise(r => setTimeout(r, 1500)); return "x" }',
    }, { allow: { starter: ['rune.job.start:daemon'] } })
    expect(project.run(['run', 'starter']).code).toBe(0)
    await until(() => files().length === 2, 'the job to start')
    expect(history('daemon')).toMatchObject([{ rune: 'daemon', state: 'running', job: true }])
    const [done] = await until(() => { const e = history('daemon'); return e[0].state === 'done' && e }, 'the job to end')
    expect(done).toMatchObject({ exit: 0, job: true })
    expect(history().map(e => e.rune).sort()).toEqual(['daemon', 'starter'])
  })

  it('a REPL session is one entry', () => {
    project = makeProject({
      '.crunes/config.json': { runes: { shell: { ...runeEntry('shell'), repl: runePath('shell') } } },
      [runePath('shell')]: 'export async function run() {}\nexport async function inputRepl() {}',
    })
    project.run(['repl', 'shell'], { input: 'SECRET-input\nmore\n' })
    expect(history()).toMatchObject([{ rune: 'shell', repl: true, state: 'done', exit: 0 }])
    expect(raw()).not.toContain('SECRET')
  })
})

it('loses none of 40 runs at once', async () => {
  runes({ ok: OK })
  await Promise.all(Array.from({ length: 40 }, () => ended(begin(['run', 'ok']))))
  const entries = history('--limit', '100')
  expect(entries).toHaveLength(40)
  expect(entries.every(e => e.state === 'done' && e.exit === 0)).toBe(true)
})

describe('crunes history', () => {
  const entry = (at, folderName, fields) => ({
    [`history/${at.replaceAll(':', '')}~${fields.pid}~${folderName}.jsonl`]:
      `${JSON.stringify({ at, rune: 'x', cwd: project.dir, ...fields })}\n`,
  })

  it('shows this folder only, or all, by rune, failure and duration', () => {
    runes({ ok: OK })
    const here = path.basename(project.dir)
    const other = path.join(project.dir, 'elsewhere', here)
    project.writeStore({
      ...entry('2026-01-01T10:00:00.000Z', here, { pid: 1, rune: 'a', ms: 100, exit: 0 }),
      ...entry('2026-01-01T10:01:00.000Z', here, { pid: 2, rune: 'b', ms: 9000, exit: 1, code: 'RUN_FAILED' }),
      ...entry('2026-01-01T10:02:00.000Z', here, { pid: 3, rune: 'a', ms: 500, exit: 0 }),
      ...entry('2026-01-01T10:03:00.000Z', here, { pid: 4, rune: 'tools:c', ms: 5, exit: 0, cwd: other }),
    })
    const pids = (...args) => history(...args).map(e => e.pid)
    expect(pids()).toEqual([3, 2, 1])
    expect(pids('--all')).toEqual([4, 3, 2, 1])
    expect(pids('a')).toEqual([3, 1])
    expect(pids('--all', 'c')).toEqual([4])
    expect(pids('--all', 'tools:c')).toEqual([4])
    expect(pids('--all', 'other:c')).toEqual([])
    expect(pids('--failed')).toEqual([2])
    expect(pids('--slow')).toEqual([2, 3, 1])
    expect(pids('--limit', '1')).toEqual([3])

    const text = project.run(['history', 'list', '--all'])
    expect(text.stdout).toContain('failed')
    expect(text.stdout).toContain('9.0 s')
    expect(project.run(['history', 'list', '--limit', 'x']).code).toBe(2)
  })

  it('reads past damaged and half-written files, and fields it does not know', () => {
    runes({ ok: OK })
    const here = path.basename(project.dir)
    const start = JSON.stringify({ at: '2026-01-01T10:00:00.000Z', rune: 'half', cwd: project.dir, pid: 999999 })
    project.writeStore({
      [`history/2026-01-01T100000.000Z~999999~${here}.jsonl`]: `${start}\n{"at":"2026-01-0`,
      [`history/2026-01-01T100100.000Z~5~${here}.jsonl`]: '',
      [`history/2026-01-01T100200.000Z~6~${here}.jsonl`]: 'not json\n',
      ...entry('2026-01-01T10:03:00.000Z', here, { pid: 7, rune: 'later', ms: 1, exit: 0, phases: { a: 1 } }),
    })
    expect(history().map(e => [e.rune, e.state])).toEqual([['later', 'done'], ['half', 'unfinished']])
  })

  it('says so when there is nothing, and can be emptied', () => {
    runes({ ok: OK })
    expect(project.run(['history', 'list']).stdout).toContain('No runs recorded')
    expect(project.run(['history', 'show', '123']).code).toBe(1)
    project.run(['run', 'ok'])
    const help = project.run(['history', '--help']).stdout
    expect(help).toContain('30 days')
    expect(help.replaceAll('\\', '/')).toContain(folder().replaceAll('\\', '/'))
    const cleared = project.run(['history', 'clear'])
    expect(cleared.stdout, cleared.report).toContain('Removed 1 entry')
    expect(history()).toEqual([])
  })
})

describe('switching it off', () => {
  it('works in the global config and with CRUNES_HISTORY, which wins', () => {
    runes({ ok: OK })
    project.writeStore({ 'config.json': { settings: { history: false } } })
    expect(project.run(['run', 'ok']).code).toBe(0)
    expect(files()).toEqual([])
    project.run(['run', 'ok'], { env: { CRUNES_NO_GLOBAL: '1' } })
    expect(files()).toEqual([])
    project.run(['run', 'ok'], { env: { CRUNES_HISTORY: '1' } })
    expect(files()).toHaveLength(1)

    project.writeStore({ 'config.json': {} })
    project.run(['run', 'ok'], { env: { CRUNES_HISTORY: '0' } })
    expect(files()).toHaveLength(1)
  })

  it('can be set with crunes config, but not by a project', () => {
    runes({ ok: OK })
    // No global config yet, as for most people who read the command in the help.
    const set = project.run(['config', 'set', '--layer', 'global', 'settings.history', 'false'])
    expect(set.code, set.report).toBe(0)
    project.run(['run', 'ok'])
    expect(files()).toEqual([])

    const byProject = project.run(['config', 'set', 'settings.history', 'true'])
    expect(byProject.code, byProject.report).toBe(1)
    expect(byProject.stderr).toContain('settings belong in the global config')
    for (const [name, value, message] of [['histroy', 'true', 'Did you mean "history"?'], ['history', '"yes"', 'must be true or false']]) {
      const wrong = project.run(['config', 'set', '--layer', 'global', `settings.${name}`, value])
      expect(wrong.stderr, wrong.report).toContain(message)
    }
  })

  it('a history that cannot be written does not disturb the run', () => {
    runes({ ok: OK })
    project.writeStore({ history: 'a file where the folder should be' })
    const result = project.run(['run', 'ok'])
    expect(result.code, result.report).toBe(0)
    expect(result.stdout.trim()).toBe('fine')
    expect(result.stderr).toBe('')
  })
})

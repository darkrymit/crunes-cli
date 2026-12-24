import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { CRUNES_BIN, makeProject, runeEntry, runePath } from './helpers.js'

let project
afterEach(() => project?.cleanup())

const CALLER = `import { rune, section } from '@utils'
export async function run(args) {
  const { key, args: callArgs, opts } = JSON.parse(args._[0])
  return section.create('result', { type: 'json', value: await rune.exec(key, callArgs, opts) })
}`

/** Runes a caller can reach through \`rune.exec\`, with the config entries they need. */
function callable(runes, entries = {}, files = {}) {
  project = makeProject({
    '.crunes/config.json': {
      runes: {
        caller: runeEntry('caller', ['rune.run:*', 'fs.read:./**']),
        ...Object.fromEntries(Object.keys(runes).map(key => [key, runeEntry(key)])),
        ...entries,
      },
    },
    [runePath('caller')]: CALLER,
    ...Object.fromEntries(Object.entries(runes).map(([key, source]) => [runePath(key), source])),
    ...files,
  })
  return (key, args, opts) => {
    const result = project.run(['run', '--format', 'json', 'caller', JSON.stringify({ key, args, opts })], { input: 'for the caller only' })
    expect(result.code, result.report).toBe(0)
    return JSON.parse(result.stdout).sections[0].data.value
  }
}

describe('rune.exec', () => {
  // Long enough to arrive in several pieces, which are cut anywhere, also inside a character.
  it('and rune.spawn keep characters whole, however the output is cut', () => {
    project = makeProject({
      '.crunes/config.json': { runes: { long: runeEntry('long'), caller: runeEntry('caller', ['rune.run:*']) } },
      [runePath('long')]: `export async function run(args) { return args._[0] + 'Привіт, світе! 🙂 '.repeat(20000) }`,
      [runePath('caller')]: `import { rune } from '@utils'
export async function run() {
  const out = []
  for (const start of ['a', 'ab', 'abc', 'abcd']) {
  const s = rune.spawn('long', [start]); let heard = ''; const end = new Promise(r => s.stdout.on('end', r)); s.stdout.on('data', c => { heard += c }); s.open(); await end
  const other = await rune.exec('long', [start], { stdin: ' ' })
  for (const t of [heard, other.stdout]) out.push(t.length > 300000 && !t.includes('\\ufffd'))
  }
  return out.join()
}`,
    })
    const { stdout, report } = project.run(['run', 'caller'])
    expect(stdout.trim(), report.slice(0, 2000)).toBe(Array(8).fill(true).join())
  })

  it('returns the sections, the output as JSON lines and status 0', () => {
    const call = callable({
      report: `import { section } from '@utils'
export async function run(args) {
  console.log('working')
  section.emit(section.create('early', { type: 'text', content: 'first' }))
  return section.create('late', { type: 'text', content: args._.join(' ') })
}`,
    })
    const result = call('report', ['a', '--', 'b'])
    expect(result).toMatchObject({ exitCode: 0, ok: true, stderr: '' })
    expect(result.sections.map(s => s.name)).toEqual(['early', 'late'])
    const events = result.stdout.trim().split('\n').map(line => JSON.parse(line))
    expect(events.map(e => [e.type, e.rune])).toEqual([['log', 'report'], ['section', 'report'], ['section', 'report']])
  })

  it('reports a failing, an unknown and a wrongly called rune', () => {
    const call = callable({
      fails: 'export async function run() { throw new Error("no luck") }',
      strict: `import { rune } from '@utils'
export async function args(b) { return b.option('--name <name>', 'A name') }
export async function run(args) { return rune.guard(args) ?? 'fine' }`,
    })
    const failed = call('fails')
    expect(failed).toMatchObject({ exitCode: 1, ok: false, sections: [] })
    expect(failed.stderr).toBe('✗ Rune "fails" failed: \nno luck\n')
    expect(JSON.parse(failed.stdout)).toMatchObject({ type: 'error', code: 'RUN_FAILED' })

    const unknown = call('nosuch')
    expect(unknown).toMatchObject({ exitCode: 1, ok: false })
    expect(unknown.stderr).toContain('Unknown key: "nosuch"')
    expect(unknown.stderr).toContain('hint: crunes list\n')

    expect(call('strict', ['--nmae', 'x'])).toMatchObject({ exitCode: 2, ok: false })
    expect(call('strict', ['--name', 'x'])).toMatchObject({ exitCode: 0, ok: true })
  })

  it('gives the called rune its own permissions, context and empty input', () => {
    const call = callable({
      reader: `import { fs, stdin, rune } from '@utils'
export async function run() {
  return JSON.stringify({ input: await stdin.read(), tty: stdin.isTTY, context: rune.context(), file: await fs.read('secret.txt').catch(e => e.message) })
}`,
    }, {}, { 'secret.txt': 'secret' })
    const seen = JSON.parse(call('reader').sections[0].data.content)
    expect(seen).toEqual({
      input: '', tty: false,
      context: { lifecycle: 'run', format: 'jsonl', plain: false, isTTY: false },
      file: "'fs.read:secret.txt' is not permitted.",
    })
  })

  it('runs a rune of a folder inside the project', () => {
    const call = callable({}, {}, {
      'sub/.crunes/config.json': { runes: { inner: runeEntry('inner') } },
      [`sub/${runePath('inner')}`]: `import { fs } from '@utils'\nexport async function run() { return 'from sub' }`,
    })
    expect(call('inner', [], { cwd: 'sub' }).sections[0].data.content).toBe('from sub')
  })

  it('captures everything a script rune prints', () => {
    const call = callable({}, { script: { run: './script.mjs' } }, { 'script.mjs': `console.log('out'); console.error('err'); process.exit(0)` })
    const result = call('script')
    expect(result).toMatchObject({ exitCode: 0, stderr: 'err\n' })
    expect(result.sections[0].data.content).toBe('out')
  })

  it('runs several at once, and runes that call runes', () => {
    const call = callable({
      leaf: `export async function run(args) { await new Promise(r => setTimeout(r, 50)); return 'leaf ' + args._[0] }`,
      branch: `import { rune } from '@utils'
export async function run() {
  const all = await Promise.all([1, 2, 3].map(n => rune.exec('leaf', [String(n)])))
  return all.map(r => r.sections[0].data.content).join(', ')
}`,
    }, { branch: runeEntry('branch', ['rune.run:leaf']) })
    expect(call('branch').sections[0].data.content).toBe('leaf 1, leaf 2, leaf 3')
  })

  it('stops an endless loop in a called rune when nothing sets a time limit', () => {
    project = makeProject({
      '.crunes/config.json': { runes: { caller: runeEntry('caller', ['rune.run:*']), loops: runeEntry('loops') } },
      [runePath('caller')]: `import { rune } from '@utils'
export async function run() {
  const results = await Promise.all([rune.exec('loops'), rune.exec('loops', [], { stdin: 'sent to a crunes of its own' })])
  return results.map(r => r.exitCode).join(' ')
}`,
      [runePath('loops')]: 'export async function run() { await null; while (true) {} }',
    })
    const result = project.run(['run', 'caller'])
    expect(result.code, result.report).toBe(0)
    expect(result.stdout.trim()).toBe('124 124')
  }, 60_000)

  it("ends a called rune at its own time limit, and with its caller's", () => {
    const limited = runeEntry('loops')
    limited.run.timeout = 1
    const call = callable({ loops: 'export async function run() { await null; while (true) {} }' }, { loops: limited })
    const own = call('loops')
    expect(own).toMatchObject({ exitCode: 124, ok: false })
    expect(own.stderr).toContain('timed out after 1s')

    const caller = runeEntry('caller', ['rune.run:*'])
    caller.run.timeout = 2
    project.write({ '.crunes/config.json': { runes: { caller, loops: runeEntry('loops') } } })
    const started = Date.now()
    const result = project.run(['run', 'caller', JSON.stringify({ key: 'loops' })])
    expect(result.code, result.report).toBe(124)
    expect(Date.now() - started).toBeLessThan(10_000)
  }, 40_000)

  it('stops what a called rune called, when the one in between reaches its limit', () => {
    const middle = runeEntry('middle', ['rune.run:loops'])
    middle.run.timeout = 1
    const call = callable({
      loops: 'export async function run() { await null; while (true) {} }',
      middle: `import { rune } from '@utils'\nexport async function run() { return (await rune.exec('loops')).stdout }`,
    }, { middle })
    // The caller goes on and ends: a loop left running would keep crunes open.
    expect(call('middle')).toMatchObject({ exitCode: 124, ok: false })
  }, 30_000)
})

describe('runes that call themselves', () => {
  /** `down <n>` calls itself n times over, `endless` without an end; both say how the call below ended. */
  const recursive = opts => makeProject({
    '.crunes/config.json': { runes: { down: runeEntry('down', ['rune.run:*']), endless: runeEntry('endless', ['rune.run:*']), partner: runeEntry('partner', ['rune.run:*']) } },
    [runePath('down')]: `import { rune } from '@utils'
export async function run({ _: [n] }) {
  if (n === '0') return 'bottom'
  const below = await rune.exec('down', [String(n - 1)], ${opts})
  if (!below.ok) throw new Error(below.stderr)
  return below.sections[0].data.content
}`,
    ...Object.fromEntries([['endless', 'partner'], ['partner', 'endless']].map(([key, other]) => [runePath(key), `import { rune } from '@utils'
export async function run() {
  const below = await rune.exec('${other}', [], ${opts})
  const error = JSON.parse(below.stdout)
  throw new Error(error.code + ' ' + error.message)
}`])),
  })

  it.each([['in one process', '{}'], ['in processes of their own', "{ stdin: 'x' }"]])('may, and are stopped when the chain has no end, %s', (_name, opts) => {
    project = recursive(opts)
    const fine = project.run(['run', 'down', '15'])
    expect(fine.code, fine.report).toBe(0)
    expect(fine.stdout.trim()).toBe('bottom')

    const started = Date.now()
    const result = project.run(['run', 'endless'])
    expect(result.code, result.report).toBe(1)
    expect(result.stderr).toContain('CALL_DEPTH')
    expect(result.stderr).toContain('endless → partner → endless → … ')
    expect(Date.now() - started).toBeLessThan(20_000)
  }, 60_000)

  it('may go deeper when the user says so', () => {
    project = recursive('{}')
    expect(project.run(['run', 'down', '30']).code).toBe(1)
    const result = project.run(['run', 'down', '30'], { env: { CRUNES_MAX_CALL_DEPTH: '40' } })
    expect(result.stdout.trim(), result.report).toBe('bottom')
  })

  it('are stopped when they are scripts that start crunes', () => {
    project = makeProject({
      '.crunes/config.json': { runes: { self: { run: './self.mjs' } } },
      'self.mjs': `import { spawnSync } from 'node:child_process'
process.exit(spawnSync(process.execPath, [${JSON.stringify(CRUNES_BIN)}, 'run', 'self'], { stdio: 'inherit' }).status)`,
    })
    const result = project.run(['run', 'self'])
    expect(result.code, result.report).toBe(1)
    expect(result.stderr).toContain('Runes call each other too deep: self → self')
  }, 60_000)

  it('may start themselves again as a job for as long as they like', async () => {
    project = makeProject({
      '.crunes/config.json': { runes: { daemon: runeEntry('daemon', ['rune.job.start:daemon', 'fs.write:count.txt']) } },
      [runePath('daemon')]: `import { fs, rune } from '@utils'
export async function run({ _: [n] }) {
  await fs.write('count.txt', n)
  if (n !== '20') await rune.job.start('daemon', [String(Number(n) + 1)])
}`,
    })
    expect(project.run(['run', 'daemon', '1']).code).toBe(0)
    const file = path.join(project.dir, 'count.txt')
    await expect.poll(() => existsSync(file) && readFileSync(file, 'utf8'), { timeout: 50_000, interval: 100 }).toBe('20')
  }, 60_000)
})

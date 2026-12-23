import { afterEach, describe, expect, it } from 'vitest'
import { makeProject, runeEntry, runePath } from './helpers.js'

let project
afterEach(() => project?.cleanup())

const wait = 'await new Promise(r => setTimeout(r, 300))'
const LINE = /^time: (\d+) ms \(starting crunes (\d+) ms, r (\d+) ms\)$/m

function rune(source, { timeout } = {}) {
  const entry = runeEntry('r')
  if (timeout) entry.run.timeout = timeout
  project = makeProject({ '.crunes/config.json': { runes: { r: entry } }, [runePath('r')]: source })
}

function expectParts({ totalMs, startMs, runeMs }, atLeast = 290) {
  expect(startMs + runeMs).toBe(totalMs)
  expect(runeMs).toBeGreaterThanOrEqual(atLeast)
  expect(startMs).toBeGreaterThan(0)
}

function partsOf(stderr) {
  const [, total, start, own] = LINE.exec(stderr)
  return { totalMs: Number(total), startMs: Number(start), runeMs: Number(own) }
}

describe('run --time', () => {
  it('says on standard error how long the run took, apart from what the rune prints', () => {
    rune(`export async function run() { ${wait}; return 'done' }`)
    const timed = project.run(['run', '--time', 'r'])
    expect(timed.code, timed.report).toBe(0)
    expectParts(partsOf(timed.stderr))

    const plain = project.run(['run', 'r'])
    expect(plain.stdout).toBe(timed.stdout)
    expect(plain.stderr).toBe('')
  })

  it('adds the times to JSON output and leaves standard error alone', () => {
    rune(`export async function run() { ${wait}; return 'done' }`)
    const json = project.run(['run', '--time', '--format', 'json', 'r'])
    expectParts(JSON.parse(json.stdout).timing)
    expect(json.stderr).toBe('')

    const events = project.run(['run', '--format', 'jsonl', '--time', 'r']).stdout.trim().split('\n').map(l => JSON.parse(l))
    expect(events.map(e => e.type)).toEqual(['section', 'timing'])
    expect(events[1].rune).toBe('r')
    expectParts(events[1].timing)
  })

  it('also when the rune fails or is stopped', () => {
    rune(`export async function run() { ${wait}; throw new Error('no luck') }`)
    const failed = project.run(['run', '--time', 'r'])
    expect(failed.code, failed.report).toBe(1)
    expect(failed.stderr).toContain('no luck')
    expectParts(partsOf(failed.stderr))
    const json = JSON.parse(project.run(['run', '--time', '--format', 'json', 'r']).stdout)
    expect(json).toMatchObject({ type: 'error', code: 'RUN_FAILED' })
    expectParts(json.timing)
    project.cleanup()

    rune('export async function run() { await new Promise(() => {}) }', { timeout: 1 })
    const stopped = project.run(['run', '--time', 'r'])
    expect(stopped.code, stopped.report).toBe(124)
    expectParts(partsOf(stopped.stderr), 990)
  })

  it('for a script, whose own output and exit status stay as they are', () => {
    project = makeProject({
      '.crunes/config.json': { runes: { r: { run: { command: './script.mjs' } } } },
      'script.mjs': `${wait}; console.log('from the script'); process.exitCode = 7`,
    })
    const result = project.run(['run', '--time', 'r'])
    expect(result.code, result.report).toBe(7)
    expect(result.stdout).toBe('from the script\n')
    expectParts(partsOf(result.stderr))
  })

  it('says nothing about time when no rune ran, and belongs to the rune after its key', () => {
    rune(`export function args(b) { return b.option('--time', 'its own') }\nexport async function run(a) { return 'time is ' + a.time }`)
    const unknown = project.run(['run', '--time', 'nosuch'])
    expect(unknown.code, unknown.report).toBe(1)
    expect(unknown.stderr).not.toContain('time:')

    const own = project.run(['run', 'r', '--time'])
    expect(own.stdout).toContain('time is true')
    expect(own.stderr).toBe('')
  })

  it('is refused by repl', () => {
    rune('export async function run() {}')
    const result = project.run(['repl', '--time', 'r'])
    expect(result.code, result.report).toBe(2)
    expect(result.stderr).toContain('Unknown option or misplaced flag: "--time".')
    expect(result.stderr).not.toContain('Did you mean')
  })
})

it('bench is gone', () => {
  rune('export async function run() {}')
  const result = project.run(['bench', 'r'])
  expect(result.code, result.report).toBe(2)
  expect(result.stderr).toContain("unknown command 'bench'")
})

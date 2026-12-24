import { createServer } from 'node:net'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { makeProject, runeEntry, runePath } from './helpers.js'

let project
afterEach(() => project?.cleanup())

/** A project with one rune, `slow`, stopped after a second. */
function slowRune(source, { allow = [], timeout = 1 } = {}) {
  const entry = runeEntry('slow', allow)
  entry.run.timeout = timeout
  project = makeProject({ '.crunes/config.json': { runes: { slow: entry } }, [runePath('slow')]: source })
  return project
}

function expectStopped(result, started) {
  expect(result.code, result.report).toBe(124)
  expect(result.stderr).toContain('Rune "slow" timed out after 1s and was stopped.')
  expect(Date.now() - started).toBeLessThan(6_000)
}

describe('a time limit counts everything a rune does', () => {
  it('waiting for a timer', () => {
    slowRune('export async function run() { await new Promise(r => setTimeout(r, 20_000)); return "late" }')
    const started = Date.now()
    expectStopped(project.run(['run', 'slow']), started)
  })

  it('waiting for a server that never answers', async () => {
    const server = createServer(() => {}).listen(0, '127.0.0.1')
    await new Promise(resolve => server.once('listening', resolve))
    const url = `http://127.0.0.1:${server.address().port}/`
    slowRune(`export async function run() { return (await fetch('${url}')).text() }`, { allow: ['http.fetch:GET::**'] })
    const started = Date.now()
    expectStopped(project.run(['run', 'slow']), started)
    server.close()
  })

  it('an endless loop that starts after something was awaited', () => {
    slowRune('export async function run() { await new Promise(r => setTimeout(r, 10)); while (true) {} }')
    const started = Date.now()
    expectStopped(project.run(['run', 'slow']), started)
  })

  it('cleaning up that never ends', () => {
    slowRune('export async function run() { return "done" }\nexport async function dispose() { await new Promise(() => {}) }')
    const started = Date.now()
    const result = project.run(['run', 'slow'])
    expect(result.code, result.report).toBe(0)
    expect(result.stdout).toContain('done')
    expect(Date.now() - started).toBeLessThan(6_000)
  })

  it('a command, which is stopped with the rune', async () => {
    slowRune(`import { shell } from '@utils'
export async function run() { await shell.exec('node late.mjs') }`, { allow: ['shell.run:node late.mjs'], timeout: 1 })
    project.write({ 'late.mjs': `import fs from 'node:fs'\nsetTimeout(() => fs.writeFileSync('late.txt', 'ran on'), 3500)` })
    const started = Date.now()
    expectStopped(project.run(['run', 'slow']), started)
    await new Promise(resolve => setTimeout(resolve, Math.max(0, started + 5_000 - Date.now())))
    expect(existsSync(path.join(project.dir, 'late.txt'))).toBe(false)
  }, 20_000)

  it('is reported to programs as TIMEOUT', () => {
    slowRune('export async function run() { await new Promise(() => {}) }')
    const result = project.run(['run', '--format', 'json', 'slow'])
    expect(result.code, result.report).toBe(124)
    expect(JSON.parse(result.stdout)).toMatchObject({ type: 'error', code: 'TIMEOUT' })
  })

  it('leaves a rune that finishes in time alone', () => {
    slowRune('export async function run() { await new Promise(r => setTimeout(r, 200)); return "in time" }', { timeout: 20 })
    const result = project.run(['run', 'slow'])
    expect(result.code, result.report).toBe(0)
    expect(result.stdout).toContain('in time')
  })
})

describe('a rune that fails while it still waits for something', () => {
  it('ends at once, when it throws and when its time is up', async () => {
    const server = createServer(() => {}).listen(0, '127.0.0.1')
    await new Promise(resolve => server.once('listening', resolve))
    const pending = `fetch('http://127.0.0.1:${server.address().port}/').catch(() => {})`
    const allow = ['http.fetch:GET::**']

    slowRune(`export async function run() { ${pending}; await new Promise(r => setTimeout(r, 100)); throw new Error('no luck') }`, { allow, timeout: 20 })
    let started = Date.now()
    const thrown = project.run(['run', 'slow'])
    expect(thrown.code, thrown.report).toBe(1)
    expect(Date.now() - started).toBeLessThan(1_800)
    project.cleanup()

    slowRune(`export async function run() { ${pending}; await new Promise(() => {}) }`, { allow })
    started = Date.now()
    expect(project.run(['run', 'slow']).code).toBe(124)
    expect(Date.now() - started).toBeLessThan(2_600)
    server.close()
  })
})

describe('a rune that returns while a request is still open', () => {
  it('ends with its result and does not wait for the answer', async () => {
    const server = createServer(() => {}).listen(0, '127.0.0.1')
    await new Promise(resolve => server.once('listening', resolve))
    slowRune(`export async function run() { fetch('http://127.0.0.1:${server.address().port}/').catch(() => {}); await new Promise(r => setTimeout(r, 100)); return 'the result' }`, { allow: ['http.fetch:GET::**'] })
    const started = Date.now()
    const { code, stdout, report } = project.run(['run', 'slow'])
    expect(code, report).toBe(0)
    expect(stdout).toContain('the result')
    expect(Date.now() - started).toBeLessThan(5_000)
    server.close()
  }, 40_000)
})

describe('a rune that runs out of memory', () => {
  it('fails and says so, also when it takes a while', () => {
    project = makeProject({
      '.crunes/config.json': { runes: { greedy: runeEntry('greedy') } },
      [runePath('greedy')]: `export async function run() {
  await new Promise(r => setTimeout(r, 400))
  const kept = []
  while (true) { kept.push(Array.from({ length: 20_000 }, (_, i) => 'item ' + i + kept.length)); if (kept.length % 5 === 0) await new Promise(r => setTimeout(r, 20)) }
}`,
    })
    const result = project.run(['run', 'greedy'])
    expect(result.code, result.report).toBe(1)
    expect(result.stderr).toContain('Rune "greedy" ran out of memory. A rune may use 128 MB.')
    expect(result.stderr).not.toContain('FATAL')
  }, 40_000)
})

describe('REPL', () => {
  const start = (source, timeout) => {
    project = makeProject({
      '.crunes/config.json': { runes: { shell: { ...runeEntry('shell'), repl: { command: runePath('shell'), timeout } } } },
      [runePath('shell')]: `export async function run() {}\n${source}`,
    })
    return input => project.run(['repl', '--format', 'jsonl', 'shell'], { input: input.map(e => JSON.stringify(e)).join('\n') + '\n' })
  }

  it("runs the rune's own cleanup when the input ends", () => {
    const send = start(`export async function inputRepl() {}
export async function disposeRepl() { console.log('cleaned up') }`, 5)
    const result = send([{ type: 'line', text: 'x' }])
    expect(result.code, result.report).toBe(0)
    expect(result.stdout.match(/cleaned up/g)).toHaveLength(1)
  })

  it.each([['jsonl', text => JSON.stringify({ type: 'line', text })], ['text', text => text]])('works through all piped input, though the rune waits, in %s', (format, line) => {
    const pause = 'await new Promise(r => setTimeout(r, 150))'
    start(`export async function repl() { ${pause}; console.log('ready') }
export async function inputRepl({ type, text }) { if (type !== 'line') return; ${pause}; console.log('ran ' + text) }
export async function disposeRepl() { ${pause}; console.log('cleaned up') }`, 5)
    const result = project.run(['repl', '--format', format, 'shell'], { input: ['one', 'two', 'three'].map(line).join('\n') + '\n' })
    expect(result.code, result.report).toBe(0)
    expect((result.stdout + result.stderr).match(/ready|ran \w+|cleaned up/g)).toEqual(['ready', 'ran one', 'ran two', 'ran three', 'cleaned up'])
  })

  it('says that an input timed out, goes on, and closes without waiting for it', () => {
    const send = start(`export async function inputRepl({ type, text }) {
  if (text === 'hang') { await new Promise(() => {}) }
  if (text === 'loop') { await null; while (true) {} }
  if (type === 'line') console.log('got ' + text)
}`, 1)
    const started = Date.now()
    const result = send([{ type: 'line', text: 'hang' }, { type: 'line', text: 'next' }, { type: 'line', text: 'loop' }])
    const events = result.stdout.trim().split('\n').map(line => JSON.parse(line))

    expect(result.code, result.report).toBe(0)
    expect(events).toContainEqual(expect.objectContaining({ type: 'error', code: 'TIMEOUT', message: 'Input timed out after 1s' }))
    expect(result.stdout).toContain('got next')
    expect(Date.now() - started).toBeLessThan(9_000)
  }, 20_000)
})

import http from 'node:http'
import net from 'node:net'
import { execFile } from 'node:child_process'
import { afterEach, describe, expect, it } from 'vitest'
import { CRUNES_BIN, makeProject, runeEntry, runePath } from './helpers.js'

let project
let server
afterEach(() => { project?.cleanup(); server?.close(); server?.closeAllConnections?.() })

const listen = async s => {
  server = s.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  return `http://127.0.0.1:${server.address().port}/`
}

/** What a rune reports of the error `body` throws. Not blocking, so that the server here can answer. */
async function caught(body) {
  project = makeProject({
    '.crunes/config.json': { runes: { r: runeEntry('r', ['http.fetch:*::**']) } },
    [runePath('r')]: `export async function run() {
  const started = Date.now()
  try { ${body}; return JSON.stringify({ done: true }) }
  catch (e) { return JSON.stringify({ name: e.name, message: e.message, code: e.code, ms: Date.now() - started }) }
}`,
  })
  const stdout = await new Promise((resolve, reject) => execFile(process.execPath, [CRUNES_BIN, '-p', 'run', 'r'], { cwd: project.dir, timeout: 8_000, env: { ...process.env, CRUNES_STORE: `${project.dir}/../store` } }, (err, out) => err ? reject(err) : resolve(out)))
  return JSON.parse(stdout)
}

const silent = () => listen(net.createServer(socket => socket.on('error', () => {})))

describe('a fetch with a signal', () => {
  it('ends when its time is up and the server never answers', async () => {
    const url = await silent()
    const error = await caught(`await fetch('${url}', { signal: AbortSignal.timeout(300) })`)
    expect(error).toMatchObject({ name: 'TimeoutError' })
    expect(error.ms).toBeLessThan(3_000)
  })

  it('ends when it is cancelled, with the reason that was given', async () => {
    const url = await silent()
    const cancelled = `const c = new AbortController(); setTimeout(() => c.abort(REASON), 200); await fetch('${url}', { signal: c.signal })`
    expect(await caught(cancelled.replace('REASON', ''))).toMatchObject({ name: 'AbortError' })
    project.cleanup()
    expect(await caught(cancelled.replace('REASON', "new Error('not needed any more')"))).toMatchObject({ message: 'not needed any more' })
  })

  it('ends while it is still sending a stream', async () => {
    const url = await silent()
    expect(await caught(`await fetch('${url}', { method: 'POST', body: new ReadableStream({ pull: () => new Promise(() => {}) }), signal: AbortSignal.timeout(300) })`)).toMatchObject({ name: 'TimeoutError' })
  })

  it('ends while the answer is still coming', async () => {
    const url = await listen(http.createServer((req, res) => { res.write('first') }))
    expect(await caught(`const r = await fetch('${url}', { signal: AbortSignal.timeout(500) }); await r.text()`)).toMatchObject({ name: 'TimeoutError' })
  })

  it('sends nothing when it was cancelled before', async () => {
    let requests = 0
    const url = await listen(http.createServer((req, res) => { requests++; res.end('hi') }))
    expect(await caught(`await fetch('${url}', { method: 'POST', signal: AbortSignal.abort() })`)).toMatchObject({ name: 'AbortError' })
    expect(requests).toBe(0)
  })

  it('is left alone when it answers in time', async () => {
    const url = await listen(http.createServer((req, res) => res.end('hi')))
    expect(await caught(`await (await fetch('${url}', { signal: AbortSignal.timeout(5_000) })).text()`)).toEqual({ done: true })
  })

  it('fails only the REPL input that made it, not the next one', () => {
    project = makeProject({
      '.crunes/config.json': { runes: { r: { ...runeEntry('r'), repl: { command: runePath('r'), permissions: { allow: ['http.fetch:*::**'] } } } } },
      [runePath('r')]: `export async function run() {}
export async function inputRepl({ type, text }) {
  if (type !== 'line') return
  try { await fetch('http://127.0.0.1:1/', text === 'stream' ? { method: 'POST', body: new ReadableStream({ start(c) { c.close() } }) } : {}) }
  catch { console.log('caught ' + text) }
}`,
    })
    const input = ['plain', 'stream', 'last'].map(text => JSON.stringify({ type: 'line', text, id: text })).join('\n') + '\n'
    const events = project.run(['repl', '--format', 'jsonl', 'r'], { input }).stdout.trim().split('\n').map(line => JSON.parse(line))
    expect(events.filter(e => e.type === 'log').map(e => e.message)).toEqual(['caught plain', 'caught stream', 'caught last'])
    expect(events.filter(e => e.type === 'error')).toEqual([])
  })
})

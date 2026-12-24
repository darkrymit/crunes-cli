import http from 'node:http'
import { spawn } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CRUNES_BIN, makeProject, runeEntry, runePath } from './helpers.js'

let project
let server
let url
beforeEach(async () => {
  server = http.createServer((req, res) => { if (req.url === '/endless') res.write('x'); else res.end('x') }).listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  url = `http://127.0.0.1:${server.address().port}`
})
afterEach(() => { project?.cleanup(); server.close(); server.closeAllConnections() })

/** Not blocking, so that the server here can answer. */
function run(args, input = '') {
  return new Promise(resolve => {
    const started = Date.now()
    const child = spawn(process.execPath, [CRUNES_BIN, '-p', ...args], { cwd: project.dir, env: { ...process.env, CRUNES_STORE: `${project.dir}/../store` } })
    let stderr = ''
    child.stderr.on('data', chunk => { stderr += chunk })
    child.stdin.end(input)
    child.on('close', code => resolve({ code, stderr, ms: Date.now() - started }))
  })
}

// On Windows, Node crashes when it is ended right after several requests at once.
describe('the exit status after several requests at once', () => {
  const requests = path => `await Promise.all([1, 2, 3].map(() => fetch('${url}${path}')${path ? '' : '.then(r => r.text())'}))`
  const failing = async (path, extra = '') => {
    project = makeProject({
      '.crunes/config.json': { runes: { r: { ...runeEntry('r', ['http.fetch:*::**']), repl: { command: runePath('r'), permissions: { allow: ['http.fetch:*::**'] } } } } },
      [runePath('r')]: `export async function run() { ${extra}; ${requests(path)}; throw new Error('the reason') }
export async function repl() { ${requests(path)}; throw new Error('the reason') }`,
    })
  }

  it('is 1 when the rune then fails', async () => {
    await failing('')
    for (let i = 0; i < 3; i++) {
      const { code, stderr } = await run(['run', 'r'])
      expect(stderr).toContain('the reason')
      expect(stderr).not.toContain('Assertion')
      expect(code).toBe(1)
    }
  })

  it('is 1 with answers nobody read and a timer still running, and does not wait for them', async () => {
    await failing('/endless', 'setTimeout(() => {}, 60000)')
    const { code, stderr, ms } = await run(['run', 'r'])
    expect(stderr).not.toContain('Assertion')
    expect(code).toBe(1)
    expect(ms).toBeLessThan(5_000)
  })

  it('is 1 when a REPL cannot start', async () => {
    await failing('')
    const { code, stderr } = await run(['repl', 'r'])
    expect(stderr).toContain('the reason')
    expect(stderr).not.toContain('Assertion')
    expect(code).toBe(1)
  })
})

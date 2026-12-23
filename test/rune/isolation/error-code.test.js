import { afterEach, beforeEach, expect, it } from 'vitest'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { runRuneInIsolate } from '../../../src/rune/isolation/runner.js'

let tmp
beforeEach(async () => { tmp = await mkdtemp(join(tmpdir(), 'crunes-error-code-')) })
afterEach(() => rm(tmp, { recursive: true, force: true }))

/** What a rune sees of the error that `call` throws. */
async function caught(call, allow) {
  const file = join(tmp, 'rune.js')
  await writeFile(file, `import * as utils from '@utils'
export async function run() {
  const { fs, sqlite, env } = utils
  try { ${call} } catch (e) { return JSON.stringify({ code: e.code, message: e.message, stack: e.stack, isError: e instanceof Error }) }
  return '{}'
}`)
  return JSON.parse(await runRuneInIsolate(file, { allow, deny: [] }, [], tmp))
}

it.each(['fs.stat', 'fs.read', 'fs.readBytes'])('a missing file is ENOENT for %s', async call => {
  const error = await caught(`await ${call}('nope.txt')`, ['fs.read:**'])
  expect(error).toMatchObject({ code: 'ENOENT', isError: true })
  expect(error.message).toMatch(/^ENOENT: no such file or directory/)
  expect(error.stack).not.toContain('code: ')
})

it('a database error keeps its code', async () => {
  const error = await caught(`const db = await sqlite.open('./', 't'); try { await db.query('not sql') } finally { await db.close() }`, ['sqlite.read:./::t', 'sqlite.write:./::t'])
  expect(error.code).toBe('ERR_SQLITE_ERROR')
})

it('a request that cannot connect says why, though Node keeps that in the cause', async () => {
  const server = createServer().listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  const { port } = server.address()
  await new Promise(resolve => server.close(resolve))
  const url = `'http://127.0.0.1:${port}/'`
  const streamed = `await fetch(${url}, { method: 'POST', body: new ReadableStream({ start(c) { c.enqueue(new Uint8Array([1])); c.close() } }) })`
  for (const call of [`await fetch(${url})`, `await utils.http.fetch(${url})`, streamed]) {
    expect(await caught(call, ['http.fetch:*::**'])).toMatchObject({ code: 'ECONNREFUSED', message: 'fetch failed' })
  }
})

it('an answer that is cut off says why', async () => {
  const server = createServer(socket => {
    socket.on('error', () => {})
    socket.once('data', () => { socket.write('HTTP/1.1 200 OK\r\ncontent-length: 100\r\n\r\nhalf'); setTimeout(() => socket.destroy(), 50) })
  }).listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  const url = `'http://127.0.0.1:${server.address().port}/'`
  try {
    expect((await caught(`await (await fetch(${url})).text()`, ['http.fetch:*::**'])).code).toBe('UND_ERR_SOCKET')
  } finally {
    server.close()
  }
})

it('an error without a code has none', async () => {
  const error = await caught(`await fs.read('denied.txt')`, [])
  expect(error.code).toBeUndefined()
  expect(error.message).toBe("'fs.read:denied.txt' is not permitted.")
})

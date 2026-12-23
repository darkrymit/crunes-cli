import { afterEach, beforeEach, expect, it } from 'vitest'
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

it('an error without a code has none', async () => {
  const error = await caught(`await fs.read('denied.txt')`, [])
  expect(error.code).toBeUndefined()
  expect(error.message).toBe("'fs.read:denied.txt' is not permitted.")
})

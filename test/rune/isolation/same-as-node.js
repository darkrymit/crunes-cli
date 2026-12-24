import { expect, beforeAll, afterAll } from 'vitest'
import { join } from 'node:path'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { runRuneInIsolate } from '../../../src/rune/isolation/runner.js'

const AsyncFunction = (async () => {}).constructor

/** Two ways to try code, for the tests of one file: in the sandbox, or there and in plain Node. */
export function sandboxTools(allow = []) {
  let tmp
  let count = 0
  beforeAll(async () => { tmp = await mkdtemp(join(tmpdir(), 'crunes-web-')) })
  afterAll(async () => { await rm(tmp, { recursive: true, force: true }) })

  async function inSandbox(body, { imports = '', permissions = allow } = {}) {
    const file = join(tmp, `rune-${count++}.js`)
    await writeFile(file, `${imports}\nexport async function run() { ${body} }`)
    return runRuneInIsolate(file, { allow: permissions, deny: [] }, [], tmp)
  }

  /** Node is the measure of what is right. */
  async function sameAsNode(body) {
    const code = `
      const attempt = f => { try { return f() } catch (e) { return 'throws ' + e.name } }
      const settle = async f => { try { return await f() } catch (e) { return 'throws ' + e.name } }
      return JSON.stringify(await (async () => { ${body} })())`
    const expected = await new AsyncFunction(code)()
    expect(await inSandbox(code)).toBe(expected)
    return JSON.parse(expected)
  }

  return { inSandbox, sameAsNode }
}

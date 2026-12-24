import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { dirname, join } from 'node:path'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { runRuneInIsolate } from '../../../src/rune/isolation/runner.js'

let project
beforeEach(async () => { project = await mkdtemp(join(tmpdir(), 'crunes-packages-')) })
afterEach(async () => { await rm(project, { recursive: true, force: true }) })

/** Writes a package as npm installs it. */
async function install(name, packageJson, files) {
  for (const [file, content] of Object.entries({ 'package.json': JSON.stringify({ name, version: '1.0.0', ...packageJson }), ...files })) {
    const target = join(project, '.crunes/node_modules', name, file)
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, content)
  }
}

/** What a rune gets from \`import * as m\`, judged by \`use\`. */
async function using(specifier, use, { allow = ['*'], deny = [], pluginDeps = null } = {}) {
  const file = join(project, 'r.rune.js')
  await writeFile(file, `import * as m from '${specifier}'\nexport async function run() { return String(${use}) }`)
  return runRuneInIsolate(file, { allow, deny }, [], project, { nodeModulesDir: join(project, '.crunes/node_modules'), pluginDeps })
}

describe('a package with several versions of itself', () => {
  const node = "import fs from 'node:fs'\nexport const from = 'node'", browser = "export const from = 'browser'"

  it.each([
    ['browser before import', { exports: { '.': { node: './node.js', browser: './web.js', import: './node.js', default: './node.js' } } }],
    ['browser inside import', { exports: { '.': { import: { node: './node.js', browser: './web.js' } } } }],
    ['node with a default', { exports: { node: './node.js', default: './web.js' } }],
    ['a browser field', { main: './node.js', browser: './web.js', type: 'module' }],
    ['a browser field per file', { main: './node.js', browser: { './node.js': './web.js' }, type: 'module' }],
  ])('gives the one for browsers: %s', async (_, packageJson) => {
    await install('two', { type: 'module', ...packageJson }, { 'node.js': node, 'web.js': browser })
    expect(await using('two', 'm.from')).toBe('browser')
  })

  it.each([
    ['exports as text', { exports: './a.js', type: 'module' }],
    ['module', { module: './a.js', main: './missing.js' }],
    ['main', { main: './a.js', type: 'module' }],
    ['main without an ending', { main: 'a', type: 'module' }],
    ['nothing named', { type: 'module' }],
  ])('works with only one: %s', async (_, packageJson) => {
    await install('one', packageJson, { 'a.js': browser, 'index.js': browser })
    expect(await using('one', 'm.from')).toBe('browser')
  })
})

describe('parts of packages', () => {
  it('can be imported, also of a package with a scope', async () => {
    await install('parts', {}, { 'index.js': '', 'chunk.js': 'module.exports = () => "part"' })
    await install('@me/parts', { type: 'module', exports: { './chunk': './src/c.js' } }, { 'src/c.js': 'export const c = "scoped"' })
    expect(await using('parts/chunk', 'm.default()')).toBe('part')
    expect(await using('@me/parts/chunk', 'm.c')).toBe('scoped')
  })

  it('are covered by the rules for the package, both ways', async () => {
    await install('parts', { type: 'module' }, { 'index.js': '', 'chunk.js': 'export const c = 1' })
    expect(await using('parts/chunk.js', 'm.c', { allow: ['module:parts'] })).toBe('1')
    expect(await using('parts/chunk.js', 'm.c', { allow: ['module:parts'], pluginDeps: { parts: '1' } })).toBe('1')
    await expect(using('parts/chunk.js', 'm.c', { allow: ['module:part'] })).rejects.toThrow('Add "module:parts" to allow')
    await expect(using('parts/chunk.js', 'm.c', { allow: ['*'], deny: ['module:parts'] })).rejects.toThrow('explicitly denied')
    await expect(using('parts/chunk.js', 'm.c', { allow: ['module:parts'], pluginDeps: {} })).rejects.toThrow('PermissionError')
  })
})

describe('older packages (CommonJS)', () => {
  it('give their names, also ones that JavaScript uses itself', async () => {
    await install('old', { main: 'i.js' }, { 'i.js': "const n = parseInt('7'); exports.parseInt = () => n; exports.default = 'd'; exports.class = 'c'; exports['a-b'] = 'ab'; exports.plain = 'p'" })
    expect(await using('old', "[m.parseInt(), m.class, m['a-b'], m.plain, m.default.default].join()")).toBe('7,c,ab,p,d')
  })

  it('do not lend the names of what a package uses to the package', async () => {
    await install('inner', {}, { 'index.js': 'exports.secret = 1' })
    await install('outer', { type: 'module' }, { 'index.js': "import i from 'inner'; export default i.secret + 1" })
    expect(await using('outer', 'Object.keys(m).join() + m.default')).toBe('default2')
  })
})

describe('a package that cannot be used says why in one line', () => {
  const reason = async (...args) => (await using(...args).catch(err => err)).message

  it('because it needs Node', async () => {
    await install('server', {}, { 'index.js': "require('node:net'); require('fs'); require('net')" })
    await install('greedy', {}, { 'index.js': "for (const a of [require('fs'), require('net'), require('tls'), require('os'), require('dns')]) a" })
    expect(await reason('server', 'm')).toBe('"server" cannot run in a sandboxed rune: it needs Node\'s own "net", "fs". Use a script rune instead.')
    expect(await reason('greedy', 'm')).toContain('and 2 more. Use a script rune instead.')
  })

  it('because it, or something it needs, is not installed', async () => {
    await install('half', {}, { 'index.js': "require('other-half')" })
    expect(await reason('yaml', 'm')).toBe('"yaml" is not installed. Looked in .crunes/node_modules.')
    expect(await reason('@me/x/part', 'm')).toBe('"@me/x" is not installed. Looked in .crunes/node_modules.')
    expect(await reason('half', 'm')).toBe('"half" cannot be loaded: it needs "other-half", which is not installed.')
  })

  it('and does not take one from a folder above', async () => {
    await mkdir(join(project, 'node_modules/above'), { recursive: true })
    await writeFile(join(project, 'node_modules/above/index.js'), '')
    expect(await reason('above', 'm')).toContain('is not installed')
  })

  it('because there is no such part, or its code is broken', async () => {
    await install('whole', { exports: { '.': './index.js' } }, { 'index.js': '' })
    await install('broken', {}, { 'index.js': 'let = = 1' })
    expect(await reason('whole/part', 'm')).toBe('"whole/part" is not a part of "whole" that can be imported.')
    expect(await reason('broken', 'm')).toMatch(/^"broken" cannot be loaded: .* \(.*index\.js:1\)$/)
  })

  it('because it is Node itself, whatever is allowed', async () => {
    for (const allow of [['*'], []]) {
      expect(await reason('node:path', 'm', { allow })).toMatch(/Node's own modules are not available in a sandboxed rune/)
      expect(await reason('node:fs', 'm', { allow })).toContain('use utils.fs instead')
    }
  })

  it('but an installed package may be called like a module of Node', async () => {
    await install('events', {}, { 'index.js': 'exports.mine = true' })
    expect(await using('events', 'm.mine')).toBe('true')
  })
})

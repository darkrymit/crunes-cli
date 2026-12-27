import { describe, it, expect } from 'vitest'
import { validateManifest } from '../../src/package/manifest.js'

const VALID = {
  format: '1',
  kind: 'plugin',
  name: 'my-plugin',
  version: '1.0.0',
  runes: {
    example: { run: { command: 'runes/example.rune.js', permissions: { allow: ['fs.read:**'], deny: [] } } },
  },
}

describe('validateManifest — format 1', () => {
  it('passes a valid .crunes-package/manifest.json', () => {
    expect(() => validateManifest(VALID)).not.toThrow()
  })

  it('accepts a run block written as a string, and a repl block', () => {
    const json = { ...VALID, runes: { a: { run: 'runes/a.rune.js', repl: { command: 'runes/a.rune.js', permissions: { allow: [] } } } } }
    expect(() => validateManifest(json)).not.toThrow()
  })

  it('passes when runes object is empty', () => {
    expect(() => validateManifest({ ...VALID, runes: {} })).not.toThrow()
  })

  it('throws on an unknown format', () => {
    expect(() => validateManifest({ ...VALID, format: '2' })).toThrow('unsupported format "2"')
  })

  it('throws when runes is missing', () => {
    const { runes: _, ...rest } = VALID
    expect(() => validateManifest(rest)).toThrow('"runes" must be an object')
  })

  it('requires a run block', () => {
    expect(() => validateManifest({ ...VALID, runes: { a: {} } })).toThrow('rune "a" has no run block')
  })

  it('accepts a native rune — a script or program — with argv, a schema, output, pass and timeout', () => {
    const json = { ...VALID, runes: {
      a: { run: { command: 'scripts/a.py', argv: ['--x'], output: 'sections', timeout: 60 }, args: { positionals: [{ spec: '<m>' }] } },
      b: { run: { command: 'kubectl', argv: ['get'], pass: 'mapped' }, args: 'schemas/b.json' },
    } }
    expect(() => validateManifest(json)).not.toThrow()
  })

  it('refuses grants on a native rune, a native REPL, and native-only fields on an isolate module', () => {
    expect(() => validateManifest({ ...VALID, runes: { a: { run: { command: 'a.sh', permissions: { allow: [] } } } } })).toThrow('runs natively with full access')
    expect(() => validateManifest({ ...VALID, runes: { a: { run: 'a.rune.js', repl: 'a.sh' } } })).toThrow('repl.command must be a *.rune.js module')
    expect(() => validateManifest({ ...VALID, runes: { a: { run: { command: 'a.rune.js', argv: ['x'] } } } })).toThrow('apply to a native handler')
    expect(() => validateManifest({ ...VALID, runes: { a: { run: 'a.rune.js', args: { options: [] } } } })).toThrow('declares its schema with its own args export')
  })

  it('refuses unknown fields and mode-scoped grants inside a block', () => {
    expect(() => validateManifest({ ...VALID, runes: { a: { run: 'runes/a.rune.js', permissions: {} } } })).toThrow('has unknown field "permissions"')
    expect(() => validateManifest({ ...VALID, runes: { a: { run: { command: 'runes/a.rune.js', permissions: { run: { allow: [] } } } } } }))
      .toThrow('run.permissions must be { "allow": [...], "deny": [...] }')
  })
})

describe('validateManifest — what only a project config may declare', () => {
  const rune = extra => () => validateManifest({ format: '1', kind: 'plugin', runes: { x: { run: 'tools/x.sh', ...extra } } })
  it('refuses several programs, a folder, variables and commands with a run', () => {
    expect(rune({ run: [{ command: 'git' }] })).toThrow('run must be a module path')
    expect(rune({ run: { command: 'git', cwd: 'x' } })).toThrow('unknown field "cwd"')
    expect(rune({ args: { commands: [{ name: 'a', run: 'git' }] } })).toThrow('only in an args block written in a config file')
  })
})

describe('validateManifest — kinds', () => {
  const LIBRARY = { format: '1', kind: 'library', main: 'src/index.js', native: 'native/index.js', types: 'index.d.ts', dependencies: { pg: '8.0.0' }, libraries: ['other'] }

  it('accepts a library, with and without a native half', () => {
    validateManifest(LIBRARY)
    validateManifest({ format: '1', kind: 'library', main: 'index.mjs' })
  })

  it.each([
    ['no kind', { kind: undefined }, 'kind must be one of plugin, library'],
    ['a kind there is not', { kind: 'constructor' }, 'kind must be one of'],
    ['no main', { main: undefined }, 'main must be a .js file'],
    ['a main outside the library', { main: '../index.js' }, 'main must be a .js file'],
    ['a native half that is no module', { native: 'native.sh' }, 'native must be a .js file'],
    ['types that are none', { types: 'index.ts' }, 'types must be a .d.ts file'],
    ['runes', { runes: {} }, 'a library has no field "runes"'],
    ['libraries that are no list', { libraries: { db: true } }, 'libraries must be a list of names'],
  ])('refuses a library with %s', (_, change, message) => {
    expect(() => validateManifest({ ...LIBRARY, ...change })).toThrow(message)
  })
})

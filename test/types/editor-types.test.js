import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { buildCrunesTypes } from '../../src/types/build-types.js'
import { syncTypes } from '../../src/core/commands/types.js'

const CLI_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const TSC_BIN = path.join(CLI_ROOT, 'node_modules/typescript/bin/tsc')

function runTsc(args, cwd) {
  try {
    const out = execFileSync(process.execPath, [TSC_BIN, ...args], { cwd, encoding: 'utf8', stdio: 'pipe' })
    return { status: 0, output: out }
  } catch (err) {
    return { status: err.status ?? 1, output: `${err.stdout ?? ''}${err.stderr ?? ''}` }
  }
}

describe('editor .d.ts types', () => {
  let tmp
  let prevStore

  beforeEach(() => {
    tmp = mkdtempSync(path.join(os.tmpdir(), 'crunes-types-test-'))
    prevStore = process.env.CRUNES_STORE
    process.env.CRUNES_STORE = path.join(tmp, 'store')
  })

  afterEach(() => {
    if (prevStore === undefined) delete process.env.CRUNES_STORE
    else process.env.CRUNES_STORE = prevStore
    rmSync(tmp, { recursive: true, force: true })
  })

  it('builds crunes.d.ts cleanly and typechecks valid @utils + lifecycle + @lib/* code via real tsc', async () => {
    // Register a fake installed library (`db`) in the isolated store
    const storeDir = process.env.CRUNES_STORE
    const libDir = path.join(storeDir, 'libraries/demo-db')
    mkdirSync(path.join(libDir, '.crunes-package'), { recursive: true })
    writeFileSync(path.join(libDir, '.crunes-package/manifest.json'), JSON.stringify({
      format: '1',
      kind: 'library',
      main: 'src/index.js',
      types: 'index.d.ts',
    }))
    writeFileSync(path.join(libDir, 'index.d.ts'), [
      'export const db: {',
      '  connect(address: string): Promise<{ query(sql: string, params?: unknown[]): Promise<Record<string, unknown>[]> }>',
      '}',
      '',
    ].join('\n'))
    mkdirSync(storeDir, { recursive: true })
    writeFileSync(path.join(storeDir, 'packages.json'), JSON.stringify({
      plugins: {},
      libraries: {
        'crunes@db': { version: '1.0.0', description: 'DB library', path: libDir },
      },
    }))

    const projectDir = path.join(tmp, 'project')
    mkdirSync(path.join(projectDir, '.crunes/runes/sample/src'), { recursive: true })
    writeFileSync(path.join(projectDir, '.crunes/config.json'), JSON.stringify({ runes: {}, libraries: { 'crunes@db': true } }))

    const result = await syncTypes({ projectRoot: projectDir, configRoot: projectDir })
    expect(result.libraries).toEqual(['db'])
    expect(result.createdJsconfig).toBe(true)
    expect(existsSync(path.join(projectDir, '.crunes/types/crunes.d.ts'))).toBe(true)
    expect(existsSync(path.join(projectDir, '.crunes/types/libraries.d.ts'))).toBe(true)

    // Enable checkJs in the test fixture jsconfig to prove real typechecking
    const jsconfigPath = path.join(projectDir, '.crunes/jsconfig.json')
    const jsconfig = JSON.parse(readFileSync(jsconfigPath, 'utf8'))
    jsconfig.compilerOptions.checkJs = true
    writeFileSync(jsconfigPath, JSON.stringify(jsconfig, null, 2))

    // Valid rune importing @utils + @lib/db + using JSDoc lifecycle types & globals
    writeFileSync(path.join(projectDir, '.crunes/runes/sample/src/index.rune.js'), [
      "import { fs, section } from '@utils'",
      "import { db } from '@lib/db'",
      '',
      '/** @param {ArgBuilder} b */',
      'export function args(b) {',
      "  b.option('--limit <n>', 'Row limit')",
      '}',
      '',
      '/** @param {ParsedArgs} a */',
      'export async function run(a) {',
      "  const text = await fs.read('README.md')",
      "  const client = await db.connect('postgres://localhost/app')",
      "  const rows = await client.query('SELECT 1')",
      "  logger.info('ran', { count: rows.length, cmd: a.$command })",
      "  return section.create('out', { type: 'text', content: text ?? '' })",
      '}',
      '',
    ].join('\n'))

    const ok = runTsc(['-p', jsconfigPath, '--noEmit'], projectDir)
    expect(ok.status, ok.output).toBe(0)

    // Mutation sensitivity: passing a number where string is required must fail tsc
    writeFileSync(path.join(projectDir, '.crunes/runes/sample/src/bad.rune.js'), [
      "import { fs } from '@utils'",
      'export async function run() {',
      '  return fs.read(12345)',
      '}',
      '',
    ].join('\n'))

    const bad = runTsc(['-p', jsconfigPath, '--noEmit'], projectDir)
    expect(bad.status).not.toBe(0)
    expect(bad.output).toContain('TS2345')
  })

  it('does not overwrite an existing .crunes/jsconfig.json on re-sync', async () => {
    const projectDir = path.join(tmp, 'keep-jsconfig')
    mkdirSync(path.join(projectDir, '.crunes'), { recursive: true })
    writeFileSync(path.join(projectDir, '.crunes/config.json'), JSON.stringify({ runes: {} }))
    writeFileSync(path.join(projectDir, '.crunes/jsconfig.json'), '{"custom":true}\n')

    const result = await syncTypes({ projectRoot: projectDir, configRoot: projectDir })
    expect(result.createdJsconfig).toBe(false)
    expect(readFileSync(path.join(projectDir, '.crunes/jsconfig.json'), 'utf8')).toBe('{"custom":true}\n')
  })

  it('typechecks @darkrymit/crunes-cli/test declarations cleanly', () => {
    const dtsDir = path.join(tmp, 'test-check')
    mkdirSync(dtsDir, { recursive: true })
    const testDts = path.join(CLI_ROOT, 'src/test/index.d.ts').replaceAll('\\', '/')
    writeFileSync(path.join(dtsDir, 'check.ts'), [
      `import { setupCrunesTest } from '${testDts.replace(/\.d\.ts$/, '.js')}'`,
      'const env = setupCrunesTest({ cwd: ".", permissions: { allow: ["fs.read:*"] }, libraries: { db: {} } })',
      'void env.cleanup()',
      '',
    ].join('\n'))
    const res = runTsc(['--noEmit', '--target', 'ES2023', '--module', 'NodeNext', '--moduleResolution', 'NodeNext', 'check.ts'], dtsDir)
    expect(res.status, res.output).toBe(0)
  })

  it('includes all @utils namespaces in buildCrunesTypes()', () => {
    const dts = buildCrunesTypes(CLI_ROOT)
    for (const ns of ['fs', 'shell', 'section', 'http', 'json', 'sqlite', 'cache', 'vars', 'env', 'ws']) {
      expect(dts).toContain(`export namespace ${ns} {`)
    }
    expect(dts).toContain("declare module '@utils'")
  })

  it('writes types and jsconfig into configRoot when configRoot differs from projectRoot', async () => {
    const projectDir = path.join(tmp, 'proj')
    const configDir = path.join(tmp, 'cfg')
    mkdirSync(path.join(configDir, '.crunes'), { recursive: true })
    mkdirSync(projectDir, { recursive: true })
    writeFileSync(path.join(configDir, '.crunes/config.json'), JSON.stringify({ runes: {} }))

    const result = await syncTypes({ projectRoot: projectDir, configRoot: configDir })
    expect(result.typesDir).toBe(path.join(configDir, '.crunes', 'types'))
    expect(existsSync(path.join(configDir, '.crunes/types/crunes.d.ts'))).toBe(true)
    expect(existsSync(path.join(configDir, '.crunes/jsconfig.json'))).toBe(true)
    expect(existsSync(path.join(projectDir, '.crunes'))).toBe(false)
  })
})

import { execSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { makeProject, PACKAGE_DIR, runeEntry, runePath } from './helpers.js'

let project
afterEach(() => project?.cleanup())

// Always packs this checkout's build, whatever CRUNES_BIN names: it tests what would be published.
it('the packed package installs in an empty project and runs a sandboxed rune', { timeout: 300_000 }, () => {
  project = makeProject({
    'package.json': { name: 'empty', private: true },
    '.crunes/config.json': { runes: { hello: runeEntry('hello') } },
    [runePath('hello')]: `import { section } from '@utils'
export async function run() { return section.create('hello', { type: 'text', content: 'Hello from the package' }) }`,
  })
  const npm = (command, cwd) => execSync(`npm ${command}`, { cwd, stdio: 'pipe', encoding: 'utf8', windowsHide: true })

  // --ignore-scripts skips prepack, which would rebuild dist while other tests use it.
  npm(`pack --ignore-scripts --pack-destination "${project.dir}"`, PACKAGE_DIR)
  const tarball = readdirSync(project.dir).find(file => file.endsWith('.tgz'))
  npm(`install --no-audit --no-fund "./${tarball}"`, project.dir)

  const bin = path.join(project.dir, 'node_modules/@darkrymit/crunes-cli/dist/cli.js')
  const result = project.run(['run', 'hello'], { bin })

  expect(result.code, result.report).toBe(0)
  expect(result.stdout).toContain('Hello from the package')
})

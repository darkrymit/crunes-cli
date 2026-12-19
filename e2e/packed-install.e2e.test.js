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
    '.crunes/config.json': { runes: { hello: runeEntry('hello', ['fs.read:./**', 'fs.write:./**']) } },
    // The large libraries are files of their own in the package, found only when a rune uses them.
    [runePath('hello')]: `import { section, yaml, xml, csv, archive, fs } from '@utils'
export async function run() {
  await archive.zip('in', 'out.zip')
  await archive.unzip('out.zip', 'zip-back')
  await archive.tar('in', 'out.tar')
  await archive.untar('out.tar', 'tar-back')
  const found = {
    yaml: yaml.parse('a: 1').a,
    xml: xml.parse('<a>2</a>').a,
    csv: csv.parse('3,4')[0][0],
    zip: await fs.read('zip-back/note.txt'),
    tar: await fs.read('tar-back/note.txt'),
  }
  return section.create('hello', { type: 'text', content: 'Hello from the package ' + JSON.stringify(found) })
}`,
    'in/note.txt': 'packed',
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
  const found = JSON.parse(result.stdout.slice(result.stdout.indexOf('{')))
  expect(found).toEqual({ yaml: 1, xml: 2, csv: '3', zip: 'packed', tar: 'packed' })
})

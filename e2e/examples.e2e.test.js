import { cpSync, existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { makeProject, PACKAGE_DIR } from './helpers.js'

// The examples live in the repository this one is checked out inside. A checkout of crunes-cli
// alone (GitHub runs it that way) has none, and these tests report themselves as skipped.
const EXAMPLES = path.resolve(PACKAGE_DIR, '..', 'examples')
const GENERATED = new Set(['node_modules', 'caches', 'jobs', 'schemas', 'sqlite'])
const names = existsSync(EXAMPLES)
  ? readdirSync(EXAMPLES).filter(name => existsSync(path.join(EXAMPLES, name, '.crunes', 'config.json')))
  : []

describe.skipIf(names.length === 0)('examples', () => {
  let project
  const run = (name, args) => project.run(args, { cwd: path.join(project.dir, name) })

  beforeAll(() => {
    project = makeProject()
    for (const name of names) {
      cpSync(path.join(EXAMPLES, name), path.join(project.dir, name), {
        recursive: true,
        filter: from => !GENERATED.has(path.basename(from)),
      })
    }
  })
  afterAll(() => project?.cleanup())

  it.each(names)('%s loads', name => {
    const result = run(name, ['list'])
    expect(result.code, result.report).toBe(0)
  })

  it('hello-world prints its greeting', () => {
    const result = run('hello-world', ['run', 'hello'])
    expect(result.code, result.report).toBe(0)
    expect(result.stdout).toContain('Hello, World!')
  })

  it('repl-sqlite-shell creates its database and answers a query', () => {
    const init = run('repl-sqlite-shell', ['run', 'init'])
    expect(init.code, init.report).toBe(0)

    const query = run('repl-sqlite-shell', ['run', 'sqlite-shell', "SELECT * FROM books WHERE genre = 'Sci-Fi'"])
    expect(query.code, query.report).toBe(0)
    expect(query.stdout).toContain('Dune')
  })
})

import { afterEach, expect, it } from 'vitest'
import { makeProject, runeEntry, runePath } from './helpers.js'

let project
afterEach(() => project?.cleanup())

it('the built program runs a sandboxed rune', () => {
  project = makeProject({
    '.crunes/config.json': { runes: { hello: runeEntry('hello') } },
    [runePath('hello')]: `import { section, md } from '@utils'
export async function run() {
  return section.create('hello', { type: 'markdown', content: md.p('Hello from the build') })
}`,
  })

  const result = project.run(['run', 'hello'])

  expect(result.code, result.report).toBe(0)
  expect(result.stdout).toContain('Hello from the build')
})

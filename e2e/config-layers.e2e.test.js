import { afterEach, expect, it } from 'vitest'
import { makeProject, runeEntry, runePath } from './helpers.js'

let project
afterEach(() => project?.cleanup())

it('a local value beats the project value, which beats the global one', () => {
  project = makeProject({
    '.crunes/config.json': {
      runes: { show: { ...runeEntry('show'), vars: { inProject: 'project', everywhere: 'project' } } },
    },
    '.crunes/config.local.json': { runes: { show: { vars: { everywhere: 'local' } } } },
    [runePath('show')]: `import { section, vars } from '@utils'
export async function run() {
  const names = ['onlyGlobal', 'inProject', 'everywhere']
  return section.create('vars', { type: 'text', content: names.map(n => n + '=' + vars.read(n)).join(' ') })
}`,
  })
  project.writeStore({
    'config.json': {
      runes: { show: { vars: { onlyGlobal: 'global', inProject: 'global', everywhere: 'global' } } },
    },
  })

  const result = project.run(['run', 'show'])

  expect(result.code, result.report).toBe(0)
  expect(result.stdout).toContain('onlyGlobal=global inProject=project everywhere=local')
})

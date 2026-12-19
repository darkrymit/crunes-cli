import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { makeProject, runeEntry, runePath } from './helpers.js'

let project
afterEach(() => project?.cleanup())

const writer = `import { fs, section } from '@utils'
export async function run() {
  await fs.write('out/result.txt', 'written')
  return section.create('done', { type: 'text', content: 'done' })
}`

const projectWith = allow => makeProject({
  '.crunes/config.json': { runes: { writer: runeEntry('writer', allow) } },
  [runePath('writer')]: writer,
})

describe('a rune that writes a file', () => {
  it('is stopped without the permission, writes nothing, and says what to allow', () => {
    project = projectWith([])

    const result = project.run(['run', 'writer'])

    expect(result.code, result.report).toBe(1)
    expect(existsSync(path.join(project.dir, 'out')), result.report).toBe(false)
    expect(result.stderr).toContain("crunes config allow writer 'fs.write:out/result.txt'")
  })

  it('writes the file once the permission is granted', () => {
    project = projectWith(['fs.write:out/**'])

    const result = project.run(['run', 'writer'])

    expect(result.code, result.report).toBe(0)
    expect(readFileSync(path.join(project.dir, 'out/result.txt'), 'utf8')).toBe('written')
  })
})

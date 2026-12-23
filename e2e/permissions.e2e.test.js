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

  it('tells a program what was denied and the one command that allows it', () => {
    project = projectWith([])
    for (const format of ['json', 'jsonl']) {
      const result = project.run(['run', '--format', format, 'writer'])
      expect(result.code, result.report).toBe(1)
      expect(JSON.parse(result.stdout)).toEqual({
        type: 'error',
        code: 'PERMISSION_DENIED',
        message: `Rune "writer" failed: \n'fs.write:out/result.txt' is not permitted.`,
        hint: "crunes config allow writer 'fs.write:out/result.txt'",
      })
    }
  })

  it('tells a program in a REPL session too, at the start and for an input', () => {
    for (const [body, input] of [[`repl() { await fs.write('a.txt', '') }\nexport async function inputRepl() {}`, ''], [`inputRepl({ type }) { if (type === 'line') await fs.write('a.txt', '') }`, '{"type":"line","text":"x","id":"1"}\n']]) {
      project = makeProject({
        '.crunes/config.json': { runes: { shell: { ...runeEntry('shell'), repl: { command: runePath('shell') } } } },
        [runePath('shell')]: `import { fs } from '@utils'\nexport async function run() {}\nexport async function ${body}`,
      })
      const result = project.run(['repl', '--format', 'jsonl', 'shell'], { input })
      const events = result.stdout.trim().split('\n').map(line => JSON.parse(line))
      expect(events, result.report).toContainEqual(expect.objectContaining({
        type: 'error', code: 'PERMISSION_DENIED', hint: "crunes config allow shell 'fs.write:a.txt' --repl",
      }))
      project.cleanup()
    }
  })

  it('writes the file once the permission is granted', () => {
    project = projectWith(['fs.write:out/**'])

    const result = project.run(['run', 'writer'])

    expect(result.code, result.report).toBe(0)
    expect(readFileSync(path.join(project.dir, 'out/result.txt'), 'utf8')).toBe('written')
  })
})

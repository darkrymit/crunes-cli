import { afterEach, describe, expect, it } from 'vitest'
import { makeProject, runeEntry, runePath } from './helpers.js'

let project
afterEach(() => project?.cleanup())

const ERROR = { severity: 'error', message: 'has no test', file: 'src/billing.js', line: 12 }
const WARNING = { severity: 'warning', message: 'link is dead', file: 'README.md' }

const checking = (items, { emit = false } = {}) => `import { section } from '@utils'
export async function run() {
  const found = section.create('check', { type: 'problems', items: ${JSON.stringify(items)} })
  ${emit ? `section.emit(found)\n  return section.create('note', { type: 'text', content: 'looked at 2 files' })` : 'return found'}
}`

function rune(source, runes = {}, files = {}) {
  project = makeProject({ '.crunes/config.json': { runes: { check: runeEntry('check'), ...runes } }, [runePath('check')]: source, ...files })
}

describe('a rune that reports problems', () => {
  it('prints them with their place and ends with status 1', () => {
    rune(checking([ERROR, WARNING, { severity: 'error', message: 'no licence' }]))
    const result = project.run(['run', 'check'])
    expect(result.code, result.report).toBe(1)
    expect(result.stdout.trim().split('\n')).toEqual([
      '[err]  src/billing.js:12  has no test',
      '[warn] README.md          link is dead',
      '[err]                     no licence',
      '2 errors, 1 warning',
    ])
    expect(result.stderr).toBe('')
  })

  it('is a success with only warnings, or with nothing found', () => {
    rune(checking([WARNING]))
    const warned = project.run(['run', 'check'])
    expect(warned.code, warned.report).toBe(0)
    expect(warned.stdout).toContain('1 warning')
    project.cleanup()

    rune(checking([]))
    const clean = project.run(['run', 'check'])
    expect(clean.code, clean.report).toBe(0)
    expect(clean.stdout.trim()).toBe('[ok] No problems')
  })

  it('gives programs the list, where a crash gives an error', () => {
    rune(checking([ERROR]))
    const json = project.run(['run', '--format', 'json', 'check'])
    expect(json.code, json.report).toBe(1)
    expect(JSON.parse(json.stdout).sections[0].data).toEqual({ type: 'problems', items: [ERROR] })

    const jsonl = project.run(['run', '--format', 'jsonl', 'check'])
    expect(jsonl.code, jsonl.report).toBe(1)
    expect(JSON.parse(jsonl.stdout)).toMatchObject({ type: 'section', section: { data: { items: [ERROR] } } })
    project.cleanup()

    rune('export async function run() { throw new Error("no luck") }')
    const crash = project.run(['run', '--format', 'json', 'check'])
    expect(crash.code, crash.report).toBe(1)
    expect(JSON.parse(crash.stdout)).toMatchObject({ type: 'error', code: 'RUN_FAILED' })
  })

  it.each(['text', 'json', 'jsonl'])('fails also when they are emitted, or left out by -s, in %s', format => {
    rune(checking([ERROR], { emit: true }))
    expect(project.run(['run', '--format', format, 'check']).code).toBe(1)
    const other = project.run(['run', '--format', format, '-s', 'note', 'check'])
    expect(other.code, other.report).toBe(1)
    expect(other.stdout).not.toContain('has no test')
  })

  it('tells a rune that calls it', () => {
    rune(checking([ERROR]), {
      all: { run: { command: runePath('all'), permissions: { allow: ['rune.run:check'] } } },
    }, {
      [runePath('all')]: `import { rune } from '@utils'
export async function run() { const r = await rune.exec('check'); return JSON.stringify([r.ok, r.exitCode, r.sections[0].data.items.length]) }`,
    })
    const result = project.run(['run', 'all'])
    expect(result.code, result.report).toBe(0)
    expect(result.stdout).toContain('[false,1,1]')
  })

  it.each(['text', 'json', 'jsonl'])('works for a script that prints sections, whose own status wins, in %s', format => {
    const script = code => `console.log(JSON.stringify(${JSON.stringify({ type: 'section', section: { name: 'check', data: { type: 'problems', items: [ERROR] } } })})); process.exitCode = ${code}`
    const entry = { check: { run: { command: './check.mjs', output: 'sections' } } }
    for (const [own, expected] of [[0, 1], [7, 7]]) {
      rune('', entry, { 'check.mjs': script(own) })
      const result = project.run(['run', '--format', format, 'check'])
      expect(result.code, result.report).toBe(expected)
      project.cleanup()
    }
  })

  it('refuses an entry of another shape', () => {
    for (const wrong of [{ severity: 'fatal', message: 'x' }, { severity: 'error' }, { ...ERROR, line: '12' }]) {
      rune(checking([wrong]))
      const result = project.run(['run', 'check'])
      expect(result.code, result.report).toBe(1)
      expect(result.stderr).toContain('of type "problems" needs "items"')
      project.cleanup()
    }
  })
})

import { afterEach, describe, expect, it } from 'vitest'
import { makeProject, runeEntry, runePath } from './helpers.js'

let project
afterEach(() => project?.cleanup())

/** A project with one rune, `r`, whose run() has this body. */
const runeWith = body => makeProject({
  '.crunes/config.json': { runes: { r: runeEntry('r') } },
  [runePath('r')]: `import { section } from '@utils'\nexport async function run() { ${body} }`,
})
const text = (name, content) => `section.create('${name}', { type: 'text', content: '${content}' })`
const contents = result => JSON.parse(result.stdout).sections.map(s => s.data.content)

describe('sections', () => {
  it('filters sections a rune emits while it runs', () => {
    project = runeWith(`section.emit(${text('a', 'first')}); section.emit(${text('b', 'second')})`)
    const result = project.run(['run', '-s', 'a', 'r'])
    expect(result.code, result.report).toBe(0)
    expect(result.stdout.trim()).toBe('first')
    expect(contents(project.run(['run', '--format', 'json', '-s', 'b', 'r']))).toEqual(['second'])
  })

  describe('a filter that matches none of the sections', () => {
    const fails = (project, format) => {
      const result = project.run(['run', '--format', format, '-s', 'nope', 'r'])
      expect(result.code, result.report).toBe(1)
      expect(result.stderr).toContain('No sections matched "nope". Available: a, b')
      if (format === 'text') expect(result.stdout).toBe('')
      else expect(JSON.parse(result.stdout)).toMatchObject({ type: 'error', code: 'NO_SECTION', message: expect.stringContaining('Available: a, b') })
    }

    it.each(['text', 'json', 'jsonl'])('fails and names them, in %s', format => {
      project = runeWith(`section.emit(${text('a', 'first')}); return ${text('b', 'second')}`)
      fails(project, format)
    })

    it.each(['text', 'json', 'jsonl'])('fails for the sections a script prints, in %s', format => {
      const line = name => `console.log(JSON.stringify({ type: 'section', section: { name: '${name}', data: { type: 'text', content: 'x' } } }))`
      project = makeProject({
        '.crunes/config.json': { runes: { r: { run: { command: './script.mjs', output: 'sections' } } } },
        'script.mjs': `${line('a')}\n${line('b')}`,
      })
      fails(project, format)
    })

    it('leaves a rune alone that had nothing to say', () => {
      project = runeWith('')
      expect(project.run(['run', '-s', 'a', 'r']).code).toBe(0)
    })
  })

  it('prints every returned section, also when two share a name', () => {
    project = runeWith(`return [${text('file', 'one')}, ${text('file', 'two')}]`)
    expect(project.run(['run', 'r']).stdout).toBe('one\n\ntwo\n\n')
    expect(contents(project.run(['run', '--format', 'json', 'r']))).toEqual(['one', 'two'])
  })

  it('prints a returned section that differs from an emitted one of the same name', () => {
    project = runeWith(`section.emit(${text('a', 'started')}); return ${text('a', 'finished')}`)
    expect(project.run(['run', 'r']).stdout).toBe('started\n\nfinished\n\n')
    expect(contents(project.run(['run', '--format', 'json', 'r']))).toEqual(['started', 'finished'])
  })

  it('prints a tree node without a description as its name alone', () => {
    project = runeWith(`return section.create('t', { type: 'tree', root: { name: 'src', children: [{ name: 'a.js' }, { name: 'b.js', description: 'B' }] } })`)
    expect(project.run(['run', 'r']).stdout).toBe('src\n|-- a.js\n`-- b.js        B\n\n')
  })

  it('prints a number as text, and gives programs a string', () => {
    project = runeWith(`return section.create('count', { type: 'text', content: 42 })`)
    expect(project.run(['run', 'r']).stdout.trim()).toBe('42')
    expect(contents(project.run(['run', '--format', 'json', 'r']))).toEqual(['42'])
  })

  it('leaves out what a condition did not produce', () => {
    project = runeWith(`return [${text('a', 'first')}, false, null, undefined]`)
    const result = project.run(['run', 'r'])
    expect(result.code, result.report).toBe(0)
    expect(result.stdout.trim()).toBe('first')
  })

  it('prints a section once when it is emitted and also returned', () => {
    project = runeWith(`const s = ${text('a', 'first')}; section.emit(s); return s`)
    expect(contents(project.run(['run', '--format', 'json', 'r']))).toEqual(['first'])
  })

  const WRONG = {
    'a table with a misnamed field': [`return section.create('t', { type: 'table', headers: ['a'], rows: [[1]] })`, 'needs "columns"'],
    'a table whose rows are objects': [`return section.create('t', { type: 'table', columns: ['a'], rows: [{ a: 1 }] })`, 'needs "rows"'],
    'an unknown type': [`section.emit({ name: 't', data: { type: 'markdwn', content: 'x' } })`, 'unknown type "markdwn"'],
    'an object that is not a section': [`return { total: 3 }`, 'section.create(name, data)'],
  }
  for (const [what, [body, message]] of Object.entries(WRONG)) {
    it(`fails for ${what}, whatever the format`, () => {
      project = runeWith(body)
      for (const format of ['text', 'json', 'jsonl']) {
        const result = project.run(['run', '--format', format, 'r'])
        expect(result.code, result.report).toBe(1)
        expect(result.stderr, result.report).toContain(message)
        expect(result.stderr).not.toContain('FATAL')
      }
    })
  }

  it('fails for a wrong section a script prints, whatever the format, after the ones that are right', () => {
    const line = (name, data) => `console.log(JSON.stringify({ type: 'section', section: { name: '${name}', data: ${data} } }))`
    project = makeProject({
      '.crunes/config.json': { runes: { r: { run: { command: './script.mjs', output: 'sections' } } } },
      'script.mjs': `${line('a', "{ type: 'text', content: 'fine' }")}\n${line('b', "{ type: 'txt' }")}`,
    })
    for (const format of ['text', 'json', 'jsonl']) {
      const result = project.run(['run', '--format', format, 'r'])
      expect(result.code, result.report).toBe(1)
      expect(result.stderr, result.report).toContain('unknown type "txt"')
      expect(result.stderr).not.toContain('FATAL')
      if (format !== 'json') expect(result.stdout).toContain('fine')
    }
  })
})

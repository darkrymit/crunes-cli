import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { makeProject, runeEntry, runePath } from './helpers.js'

let project
afterEach(() => project?.cleanup())

const start = (runes = {}, files = {}) => { project = makeProject({ '.crunes/config.json': { runes }, ...files }) }
const docs = (...args) => project.run(['docs', ...args])
const text = (...args) => { const result = docs(...args); expect(result.code, result.report).toBe(0); return result.stdout }
const data = (...args) => JSON.parse(text(...args, '--format', 'json'))

/** A plugin turned on in the project, with a knowledge base in docs/. */
function withPlugin(pages, { enabled = true, vars, name = 'kit' } = {}) {
  start({ 'mkt@kit:tool': vars && { vars } }, {
    '.crunes/config.json': { runes: vars ? { [`mkt@${name}:tool`]: { vars } } : {}, plugins: { [`mkt@${name}`]: enabled } },
  })
  project.writeStore({
    'kit/.crunes-package/manifest.json': { format: '1', kind: 'plugin', runes: { tool: { description: 'The tool', vars: { enable: ['build', 'ship'], root: 'src' }, run: { command: 'src/index.rune.js', permissions: { allow: ['fs.read:${vars:root}/**'] } } } } },
    'kit/src/index.rune.js': `import { vars } from '@utils'
export const args = b => { for (const name of vars.read('enable')) b.command(name, 'Do ' + name, c => c.positional('<what>', 'What')); return b }
export const run = async () => 'ran'`,
    ...Object.fromEntries(Object.entries(pages).map(([file, page]) => [`kit/docs/${file}`, page])),
  })
  project.writeStore({ 'packages.json': { format: '1', plugins: { [`mkt@${name}`]: { version: '1.0.0', description: 'A kit', path: path.join(project.env.CRUNES_STORE, 'kit') } }, libraries: {} } })
}

const ROOT = '---\nknowledge_base_version: "0.1"\nknowledge_base: kit-kb\n---\n# Kit\n\nHow to use the kit. More of it.\n\n* [Shipping](/recipes/shipping.md) - How to ship.\n'
const SHIPPING = `---
type: recipe
title: Shipping
description: How to ship.
knowledge_base_template: mustache
---
# Shipping

With {{rune.tool.key}} in {{rune.tool.vars.root}}, allowed:{{#rune.tool.allow}} {{.}}{{/rune.tool.allow}}

{{#rune.tool.commands.ship}}
## Ship it

Run \`crunes run {{usage}}\` with {{version}}: {{description}}. See [the kit](/index.md), [again](knowledge-base:kit-kb/recipes/shipping.md) and [reading](knowledge-base:crunes/utils/fs.md#read).
{{/rune.tool.commands.ship}}
{{#rune.tool.commands.build}}
## Build it

<!-- also: compile -->

Run it.
{{/rune.tool.commands.build}}
`

describe('crunes docs', () => {
  it('opens every reference its index names, as text and as data', () => {
    start()
    const index = data('list')[0].items
    expect(index.map(i => i.reference)).toEqual(['recipes/', 'reference/', 'exports/', 'utils/', 'globals/'])
    const pages = data('list', ...index.map(i => i.reference)).flatMap(folder => folder.items)
    expect(pages.length).toBeGreaterThan(40)
    expect(pages.filter(p => !p.description).map(p => p.reference)).toEqual([])
    const read = data('read', ...pages.map(p => p.reference))
    expect(read.map(p => p.reference)).toEqual(pages.map(p => p.reference))
    const outlines = data('list', ...pages.map(p => p.reference))
    const sections = outlines.flatMap(o => o.items.map(i => i.reference))
    expect(data('read', ...sections).map(s => s.reference)).toEqual(expect.arrayContaining(sections))
    expect(text('list')).toContain('archive cache codec')
  })

  it('gives as much as the end of a reference says', () => {
    start()
    expect(text('read', 'fs.stat')).toBe(text('utils', 'fs.stat'))
    expect(text('read', 'utils/fs#stat')).toMatch(/^--- utils\/fs#stat\n```ts\nfs\.stat\(path: string\)/)
    expect(text('read', 'utils/fs#')).toMatch(/^--- utils\/fs#\n[\s\S]*\n {2}utils\/fs#stat +Returns structural metadata/)
    expect(text('read', 'utils/fs')).toContain('# fs\n')
    expect(text('read', 'utils/')).toMatch(/^--- utils\/\n/)
    expect(text('read', 'utils/fs#read*').match(/^--- .*$/gm)).toEqual(['read', 'readBytes', 'readBytesStream', 'readLinesStream', 'readStream'].map(n => `--- utils/fs#${n}`))
    expect(text('globals', 'web.fetch')).toBe(text('read', 'globals.fetch'))
    expect(text('read', 'reference/permissions#grammar')).toContain('fs.read:src/**')
    expect(text('read', 'shell.job.start', 'globals.fetch', 'knowledge-base:utils/time.md').match(/^--- .*$/gm)).toEqual(['--- utils/shell#job.start', '--- globals/web#fetch', '--- utils/time'])
  })

  it('gives the good ones beside an unknown one, and names what was meant', () => {
    start()
    const result = docs('read', 'fs.stat', 'fs.sttat', 'util/fs')
    expect(result.code).toBe(1)
    expect(result.stdout.match(/^--- /gm)).toHaveLength(1)
    expect(result.stderr).toContain('Did you mean "utils/fs#stat"?')
    expect(result.stderr).toContain('Did you mean "utils/fs"?')
    const [stat, unknown] = JSON.parse(docs('utils', 'fs.stat', 'fs.sttat', '--format', 'json').stdout)
    expect(stat).toMatchObject({ reference: 'utils/fs#stat', kind: 'function', params: [{ name: 'path', type: 'string' }], permissions: ['fs.read:<path>'] })
    expect(unknown).toMatchObject({ reference: 'fs.sttat', error: { code: 'NOT_FOUND' } })
  })

  it('gives the same functions as a page and as data', () => {
    start()
    const everything = data('utils', '*')
    expect(everything.length).toBeGreaterThan(20)
    for (const group of [...everything, ...data('globals', '*')]) {
      const named = [...new Set(group.members.map(m => m.name))]
      const outline = data('list', group.reference)[0].items.map(i => i.reference.split('#')[1])
      expect(outline, group.reference).toEqual(expect.arrayContaining(named))
    }
    expect(data('utils', 'globals.fetch')[0]).toMatchObject({ reference: 'globals/web#fetch', text: expect.stringContaining('fetch(input') })
    expect(data('utils')).toEqual(everything.map(({ reference, name }) => ({ reference, name, description: expect.any(String) })))
  })

  it('finds functions by what they do', () => {
    start()
    const first = (...words) => data('search', ...words).slice(0, 3).map(r => r.reference)
    expect(first('read', 'a', 'file', 'line', 'by', 'line')[0]).toBe('utils/fs#readLinesStream')
    expect(first('delete', 'folder')[0]).toBe('utils/fs#remove')
    expect(first('send', 'a', 'message', 'to', 'a', 'server')).toEqual(expect.arrayContaining(['utils/http#fetch', 'utils/ws#client']))
    expect(first('run', 'a', 'command')[0]).toBe('utils/shell#exec')
    expect(first('find', 'files')).toEqual(first('find', 'file'))
    expect(first('caches', 'expire')[0]).toBe('utils/cache#open')
    expect(data('search', 'file', '-n', '4')).toHaveLength(4)
    expect(text('search', 'xyzzy')).toContain('Nothing fits "xyzzy"')
  })

  it('says what the runes of this project may do', () => {
    start({ r: runeEntry('r', ['fs.read:src/**']) }, { [runePath('r')]: 'export const run = () => 1' })
    expect(text('read', 'utils/fs#allowed-here')).toContain('- `r`: `fs.read:src/**`')
    expect(text('read', 'utils/http#allowed-here')).toContain('The config of this project gives no rune a `http` permission.')
    project.write({ '.crunes/config.json': '{ broken' })
    const broken = docs('read', 'utils/fs')
    expect(broken.code, broken.report).toBe(0)
    expect(broken.stdout).toContain('Unknown, because the config cannot be read: config.json is invalid JSON')
    expect(broken.stderr).toContain('Without the plugins and libraries')
  })
})

/**
 * Carry out what a recipe says: files that a code block names in its first line or in the line above
 * it are written, and crunes commands are run. A comment says when one ends with another status.
 */
function follow(recipe) {
  const page = text('read', recipe)
  let ran = 0
  for (const [, before, language, body] of page.matchAll(/(?:^`([^`\n]+)`:\n\n)?^```(\w+)\n([\s\S]*?)^```$/gm)) {
    const file = before ?? /^\/\/ (\S+\/\S+)\n/.exec(body)?.[1]
    if (file) project.write({ [file]: body })
    if (language !== 'bash') continue
    for (const line of body.trim().split('\n')) {
      const [, command, status = '0'] = /^crunes (.*?)(?: # ends with status (\d+))?$/.exec(line) ?? []
      if (!command || command.includes('<')) continue
      const words = [...command.matchAll(/'([^']*)'|"([^"]*)"|(\S+)/g)].map(m => m[1] ?? m[2] ?? m[3])
      const result = project.run(words)
      expect(result.code, result.report).toBe(Number(status))
      ran++
    }
  }
  return ran
}

describe('the recipes', () => {
  it('lead from an empty folder to a rune', () => {
    project = makeProject({ 'README.md': '# Read me\n\nTwo.\n' })
    expect(follow('recipes/first-rune')).toBe(9)
    const run = project.run(['run', '--format', 'json', 'lines', 'README.md'])
    expect(JSON.parse(run.stdout).sections[0].data).toMatchObject({ type: 'table', rows: [['README.md', 4]] })
    expect(text('read', 'recipes/first-rune')).not.toContain('init')
  })

  it('lead to a plugin with knowledge of its own', () => {
    start()
    expect(follow('recipes/write-plugin')).toBe(6)
    expect(text('read', 'demo/recipes/start')).toContain('Run `crunes run demo:example`.')
  })

  it('change the config, find mistakes and report problems', () => {
    start({ todo: runeEntry('todo', ['fs.read:notes.txt']), lines: runeEntry('lines') }, { 'notes.txt': 'a\nTODO: b\n', [runePath('lines')]: "import { fs } from '@utils'\nexport const run = () => fs.read('notes.txt')" })
    follow('recipes/good-runes')
    expect(follow('recipes/change-config')).toBe(6)
    expect(follow('recipes/errors')).toBe(2)
    expect(follow('recipes/blocked')).toBe(1)
    const todo = project.run(['run', 'todo'])
    expect(todo.code, todo.report).toBe(1)
    expect(todo.stdout).toContain('TODO: b')
    expect(project.run(['run', 'lines']).code).toBe(77)
    expect(text('read', 'recipes/blocked#latest-refusals')).toMatch(/- today .*`lines`: denied fs\.read/)
    expect(text('read', 'recipes/errors#latest-failures')).toMatch(/`todo`: found problems/)
  })
})

describe('the knowledge base of a plugin', () => {
  it('is there while the plugin is turned on', () => {
    withPlugin({ 'index.md': ROOT, 'recipes/shipping.md': SHIPPING })
    expect(text('list')).toMatch(/^kit\/ +How to use the kit\.\n +recipes\//m)
    expect(data('search', 'compile')[0].reference).toBe('kit/recipes/shipping#build-it')
    project.write({ '.crunes/config.json': { runes: {}, plugins: { 'mkt@kit': false } } })
    expect(text('list')).not.toContain('kit/')
    expect(docs('read', 'kit/recipes/shipping').code).toBe(1)
  })

  it('knows the rune as it is here, and does not mention what is turned off', () => {
    withPlugin({ 'index.md': ROOT, 'recipes/shipping.md': SHIPPING })
    const page = text('read', 'kit/recipes/shipping')
    expect(page).toContain('With kit:tool in src, allowed: fs.read:./src/**')
    expect(page).toMatch(/Run `crunes run kit:tool ship <what>` with \d+\.\d+\.\d+: Do ship\. See \[the kit\]\(kit\/\), \[again\]\(kit\/recipes\/shipping\) and \[reading\]\(utils\/fs#read\)\./)
    expect(text('read', 'knowledge-base:kit-kb/recipes/shipping')).toBe(page)
    expect(page).not.toContain('also:')
    project.write({ '.crunes/config.json': { runes: { 'mkt@kit:tool': { vars: { enable: ['build'], root: 'lib' } } }, plugins: { 'mkt@kit': true } } })
    const now = text('read', 'kit/recipes/shipping')
    expect(now).toContain('in lib, allowed: fs.read:./lib/**')
    expect(now).toContain('## Build it')
    expect(now).not.toMatch(/ship it/i)
    expect(data('search', 'ship').map(r => r.reference)).not.toContain('kit/recipes/shipping#ship-it')
  })

  it('has no page about a command that is turned off', () => {
    const only = '---\ntitle: Ship\ndescription: All about shipping.\nknowledge_base_template: mustache\n---\n{{#rune.tool.commands.ship}}\n# Ship\n\nHow.\n{{/rune.tool.commands.ship}}\n'
    withPlugin({ 'index.md': ROOT, 'recipes/ship.md': only, 'recipes/other.md': '# Other\n\nx' })
    expect(text('list', 'kit/recipes/')).toContain('All about shipping.')
    project.write({ '.crunes/config.json': { runes: { 'mkt@kit:tool': { vars: { enable: ['build'] } } }, plugins: { 'mkt@kit': true } } })
    expect(text('list', 'kit/recipes/')).not.toMatch(/ship/i)
    expect(data('search', 'shipping')).toEqual([])
    expect(docs('read', 'kit/recipes/ship').code).toBe(1)
  })

  it('shows its rune and commands by the names the index prints', () => {
    withPlugin({ 'index.md': ROOT })
    expect(text('rune')).toContain('kit:tool')
    expect(text('rune', 'kit:tool.build', 'kit:tool.*', 'mkt@kit:tool.ship').match(/^--- .*$/gm)).toEqual(['--- kit:tool.build', '--- kit:tool.build', '--- kit:tool.ship', '--- mkt@kit:tool.ship'])
    expect(data('rune').map(r => r.reference)).toEqual(['kit:tool'])
    expect(docs('rune', 'kit:nope').stderr).toContain('Unknown rune: "kit:nope"')
  })

  it('counts what the config adds for its rune', () => {
    withPlugin({ 'index.md': ROOT })
    project.run(['permissions', 'allow', 'mkt@kit:tool', 'fs.read:notes.txt'])
    expect(text('read', 'utils/fs#allowed-here')).toContain('- `mkt@kit:tool`: `fs.read:notes.txt`')
    project.write({ '.crunes/config.json': { runes: { r: runeEntry('r', ['*']) } } })
    expect(text('read', 'utils/http#allowed-here')).toContain('- `r`: `*`')
  })

  it('does not end a search when one page cannot be filled in', () => {
    withPlugin({ 'index.md': ROOT, 'a.md': '---\nknowledge_base_template: mustache\n---\n# A\n\n## zebra\n\n{{rune.tool.colour}}', 'b.md': '# B\n\n## zebra\n\nx' })
    const result = docs('search', 'zebra', '--format', 'json')
    expect(result.code, result.report).toBe(0)
    expect(JSON.parse(result.stdout).map(r => r.reference)).toContain('kit/b#zebra')
    expect(result.stderr).toContain('no value for {{rune.tool.colour}}')
  })

  it('needs only the runes a page names', () => {
    withPlugin({ 'index.md': ROOT, 'a.md': '---\nknowledge_base_template: mustache\n---\n# A\n\n{{rune.tool.key}}' })
    const store = path.join(project.env.CRUNES_STORE, 'kit')
    project.writeStore({ 'kit/.crunes-package/manifest.json': { format: '1', kind: 'plugin', runes: { tool: { run: { command: 'src/index.rune.js' }, vars: { enable: [] } }, bad: { run: { command: 'src/bad.rune.js' } } } }, 'kit/src/bad.rune.js': "export const args = () => { throw new Error('bad args') }; export const run = () => 1" })
    expect(store).toBeTruthy()
    expect(text('read', 'kit/a')).toContain('kit:tool')
    const bad = docs('rune', 'kit:bad', '--format', 'json')
    expect(bad.code, bad.report).toBe(1)
    expect(JSON.parse(bad.stdout)[0].error).toMatchObject({ code: 'FAILED', message: expect.stringContaining('bad args') })
  })

  it('says so when a page asks for what nobody knows, and gives the others', () => {
    withPlugin({ 'index.md': ROOT, 'a.md': '---\nknowledge_base_template: mustache\n---\n# A\n\n{{rune.tool.colour}}', 'b.md': '# B\n\nPlain {{text}}.' })
    const result = docs('read', 'kit/a', 'kit/b')
    expect(result.code, result.report).toBe(1)
    expect(result.stderr).toContain('"kit/a" cannot be filled in for this project: no value for {{rune.tool.colour}}')
    expect(result.stdout).toContain('Plain {{text}}.')
  })

  it('needs an index that says it is one', () => {
    withPlugin({ 'index.md': '# Just a folder', 'a.md': '# A' })
    expect(text('list')).not.toContain('kit/')
  })

  it('has its full name when crunes has a folder called the same', () => {
    for (const name of ['utils', 'lib', 'crunes']) {
      project?.cleanup()
      withPlugin({ 'index.md': ROOT, 'a.md': '# A\n\nSome.' }, { name })
      expect(text('read', `mkt@${name}/a`)).toContain('Some.')
    }
    expect(text('read', 'utils/fs#stat')).toContain('fs.stat(')
  })
})

describe('a library', () => {
  it('is a page made from its types, with pages of its own below it', () => {
    start()
    project.write({ '.crunes/config.json': { runes: {}, libraries: { 'mkt@notes': true } } })
    project.writeStore({
      'notes/.crunes-package/manifest.json': { format: '1', kind: 'library', main: 'index.js', types: 'index.d.ts' },
      'notes/index.js': 'export const notes = {}',
      'notes/index.d.ts': '/** Notebooks. */\nexport const notes: {\n  /** Open one. Requires `notes.open:<title>` permission.\n   * @param title its title */\n  open(title: string): Promise<Note>\n}\nexport interface Note {\n  /** Add a line. */\n  add(line: string): void\n}\n',
      'notes/docs/index.md': '---\nknowledge_base_version: "0.1"\nknowledge_base: notes\n---\n# Notes\n\nWorking with notebooks.\n',
      'notes/docs/recipes/sort.md': '---\ntitle: Sort\ndescription: How to sort.\n---\n# Sort\n\nBy hand.\n',
      'packages.json': { format: '1', plugins: {}, libraries: { 'mkt@notes': { version: '1.0.0', description: 'Notebooks', path: path.join(project.env.CRUNES_STORE, 'notes') } } },
    })
    expect(text('library', 'notes.open')).toBe(text('read', '@lib/notes#open'))
    expect(text('library', 'notes.open')).toContain('- `title`: its title')
    expect(data('library', 'notes.open')).toEqual([{ reference: '@lib/notes#open', name: 'open', kind: 'function', description: expect.stringContaining('Open one.'), signature: 'notes.open(title: string): Promise<Note>', permissions: ['notes.open:<title>'] }])
    expect(text('library', 'notes')).toContain("import { notes } from '@lib/notes'")
    expect(data('library', 'notes')[0].members.map(m => m.name)).toEqual(['open', 'Note', 'Note.add'])
    expect(text('library', 'notes.add')).toContain('--- @lib/notes#Note.add')
    expect(text('list', '@lib/notes/')).toContain('@lib/notes/recipes/')
    expect(text('read', 'lib/notes/recipes/sort')).toContain('By hand.')
    expect(data('search', 'add', 'a', 'line')[0].reference).toBe('@lib/notes#Note.add')
  })
})

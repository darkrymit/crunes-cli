import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { walk } from './ts-walker.js'
import { flatten, sectionsFor } from './api-pages.js'
import { firstSentence, splitFrontMatter } from './markdown.js'
import { renderFirst } from './template.js'

// The first of two steps, at build time: written pages and the types of the API become one knowledge
// base in the format of `knowledge-base`. The second, filling in what is true here, is up to the reader.

const SOURCE = path.join(import.meta.dirname, 'knowledge')
const TYPES = path.join(import.meta.dirname, 'generated')

const read = file => readFileSync(path.join(SOURCE, file), 'utf8').replaceAll('\r\n', '\n')
const written = file => existsSync(path.join(SOURCE, file)) ? read(file).trim() : ''
const membersOf = (file, known) => walk(JSON.parse(readFileSync(path.join(TYPES, file), 'utf8'))).map(ns => ({ ...ns, members: flatten(ns.members, known) }))

const sectionsText = sections => sections.map(({ name, also, text }) => [`## ${name}`, also && `<!-- also: ${also} -->`, text].filter(Boolean).join('\n\n')).join('\n\n')

function page({ type, title, description, template }, parts) {
  const head = { type, title, description: JSON.stringify(description), ...(template && { knowledge_base_template: 'mustache' }) }
  return `---\n${Object.entries(head).map(([key, value]) => `${key}: ${value}`).join('\n')}\n---\n# ${title}\n\n${parts.filter(Boolean).join('\n\n')}\n`
}

/** What the runes of a project may do of all this, filled in when the page is read. */
const allowed = capability => `## Allowed here

{{{#configProblem}}}
Unknown, because the config cannot be read: {{{configProblem}}}
{{{/configProblem}}}
{{{^configProblem}}}
{{{#granted.${capability}}}}
- \`{{{key}}}\`:{{{#allow}}} \`{{{.}}}\`{{{/allow}}}
{{{/granted.${capability}}}}
{{{^granted.${capability}}}}
The config of this project gives no rune a \`${capability}\` permission.
{{{/granted.${capability}}}}
{{{/configProblem}}}`

/**
 * All pages by path, and the API as data. `capabilities` are the names of the permissions there are.
 */
export function buildKnowledge({ capabilities }) {
  const known = name => capabilities.includes(name)
  const words = JSON.parse(read('words.json'))
  const wordsOf = name => Object.fromEntries(Object.entries(words).filter(([key]) => key.startsWith(`${name}.`)).map(([key, value]) => [key.slice(name.length + 1), value]))
  const groups = JSON.parse(read('groups.json'))
  const files = {}
  const add = (file, text, values = {}) => { files[file] = renderFirst(text, values) }

  const utils = membersOf('utils-api.json', known)
  for (const ns of utils) {
    const own = capabilities.some(c => c.startsWith(`${ns.name}.`))
    const [first, ...rest] = ns.description.split(/\n\s*\n/)
    add(`utils/${ns.name}.md`, page({ type: 'util', title: ns.name, description: firstSentence(ns.description), template: own },
      [first, ...rest, written(`utils/${ns.name}.md`), sectionsText(sectionsFor(ns.members, `${ns.name}.`, wordsOf(ns.name))), own && allowed(ns.name)]))
  }

  const everyGlobal = membersOf('globals-api.json', known)[0].members
  const globals = Object.entries(groups.globals).map(([name, { description, members }]) => ({ kind: 'namespace', name, description, members: members.flatMap(m => everyGlobal.filter(g => g.name === m)) }))
  for (const { name, description, members } of globals) {
    add(`globals/${name}.md`, page({ type: 'global', title: name, description }, [description, written(`globals/${name}.md`), sectionsText(sectionsFor(members, '', wordsOf('globals')))]))
  }

  const lifecycle = membersOf('lifecycle-api.json', known)[0].members
  const pages = dir => readdirSync(path.join(SOURCE, dir)).filter(f => f.endsWith('.md') && f !== 'index.md')
  for (const file of pages('exports')) {
    const members = groups.exports[file.slice(0, -3)].flatMap(m => lifecycle.filter(l => l.name === m))
    add(`exports/${file}`, read(`exports/${file}`), { api: sectionsText(sectionsFor(members, '')) })
  }
  for (const dir of ['recipes', 'reference']) for (const file of pages(dir)) add(`${dir}/${file}`, read(`${dir}/${file}`))

  for (const dir of ['recipes', 'reference', 'exports', 'utils', 'globals']) {
    const lines = Object.keys(files).filter(f => path.posix.dirname(f) === dir).sort().map(file => {
      const { title, description } = frontMatter(files[file])
      return `* [${title}](/${file}) - ${description}`
    })
    add(`${dir}/index.md`, read(`${dir}/index.md`), { pages: lines.join('\n') })
  }
  const folders = ['recipes', 'reference', 'exports', 'utils', 'globals'].map(dir => {
    const { body } = splitFrontMatter(files[`${dir}/index.md`])
    return `* [${/^# (.*)$/m.exec(body)[1]}](/${dir}/index.md) - ${firstSentence(body.replace(/^# .*$/m, ''))}`
  })
  add('index.md', read('index.md'), { pages: folders.join('\n') })
  return { files, api: { utils, globals }, everyGlobal, lifecycle }
}

const frontMatter = text => Object.fromEntries(splitFrontMatter(text).head.split('\n').map(line => /^(\w+): (.*)$/.exec(line)).filter(Boolean).map(([, key, value]) => [key, value.startsWith('"') ? JSON.parse(value) : value]))


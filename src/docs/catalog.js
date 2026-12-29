import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { enabledKeys, loadConfig } from '../core/config.js'
import { listOf, shortName } from '../package/kinds.js'
import { loadManifest } from '../package/manifest.js'
import { loadRegistry } from '../package/registry.js'
import { parseYaml } from '../rune/api/yaml.js'
import { output } from '../shared/output.js'
import { readTypes } from './library-types.js'
import { firstSentence, linksAsReferences, sectionsOf, shown, splitFrontMatter } from './markdown.js'
import { namesIn, render } from './template.js'
import { valuesFor } from './values.js'

// All the knowledge there is here, as one: the base that ships with crunes, and those of the
// packages turned on in this project.

const here = path.dirname(fileURLToPath(import.meta.url))
/** Made by build-knowledge.js. Beside the program, or in a checkout below its source. */
const OWN = [path.join(here, 'generated', 'knowledge'), path.join(here, 'knowledge')].find(dir => existsSync(path.join(dir, 'api.json')))

/** What to look at first comes first. */
const OWN_FOLDERS = ['', 'recipes', 'reference', 'exports', 'utils', 'globals']

/** The API of runes as data: `utils` and `globals`, each a list of groups with their members. */
export const readApi = () => JSON.parse(readFileSync(path.join(OWN, 'api.json'), 'utf8'))

/** What nearly every page has before it, which can be read without loading a YAML library. */
const SIMPLE = /^(\w+): (?:("(?:[^"\\]|\\["\\])*")|([A-Za-z][\w ().,-]*))$/

function parseHead(head, where) {
  if (head === null) return {}
  const lines = head.split('\n').map(line => SIMPLE.exec(line))
  if (lines.every(Boolean) && !lines.some(([, , , plain]) => /^(true|false|null|yes|no|on|off)$/i.test(plain))) return Object.fromEntries(lines.map(([, key, quoted, plain]) => [key, quoted ? JSON.parse(quoted) : plain]))
  try {
    const data = parseYaml(head, where)
    return data !== null && typeof data === 'object' ? data : {}
  } catch (err) {
    output.warn(err.message)
    return {}
  }
}

/** By name without the ending, so that `args` stands before `args-repl`. */
const byName = (a, b) => a.slice(0, -3) < b.slice(0, -3) ? -1 : 1

/** The pages and folders of a knowledge base. `prefix` comes before their references, such as `knowledge-base/`. */
function readBundle(dir, prefix, context) {
  const pages = []
  const folders = []
  for (const file of readdirSync(dir, { recursive: true }).map(f => f.replaceAll('\\', '/')).filter(f => f.endsWith('.md')).sort(byName)) {
    const { head, body } = splitFrontMatter(readFileSync(path.join(dir, file), 'utf8'))
    const data = parseHead(head, path.join(dir, file))
    const title = /^\s*# (.+)/.exec(body)?.[1]
    if (file === 'index.md' && data.knowledge_base && !context.prefixes.has(String(data.knowledge_base))) context.prefixes.set(String(data.knowledge_base), prefix)
    const name = file.slice(0, -3)
    if (path.posix.basename(name) === 'log') continue // OKF keeps it for the history of the base
    if (path.posix.basename(name) === 'index') {
      const intro = body.replace(/^# .*$/m, '').split(/^(?:[*-] |## )/m)[0].trim()
      folders.push({ reference: (prefix + name.replace(/(^|\/)index$/, '')).replace(/\/$/, ''), title: title ?? '', description: firstSentence(intro), intro })
      continue
    }
    let text
    pages.push({
      reference: prefix + name,
      title: String(data.title ?? title ?? path.posix.basename(name)),
      description: String(data.description ?? ''),
      words: Array.isArray(data.tags) ? data.tags.join(' ') : '',
      template: data.knowledge_base_template === 'mustache',
      raw: body,
      async text() {
        return text ??= linksAsReferences(data.knowledge_base_template === 'mustache' ? render(body, await valuesFor(namesIn(body), context)) : body, prefix, context.prefixes).trim()
      },
    })
  }
  // A folder without an index of its own is still a way to its pages.
  for (const { reference } of pages) {
    for (let above = folderOf(reference); above && above !== prefix.slice(0, -1); above = folderOf(above)) {
      if (!folders.some(f => f.reference === above)) folders.push({ reference: above, title: path.posix.basename(above), description: '', intro: '' })
    }
  }
  return { pages, folders }
}

const paragraph = comment => comment.replace(/^@param (\w+)\s+(?:- )?/gm, '- `$1`: ').replace(/^@returns?\s+/gm, 'Returns: ').replace(/(\S)\n- `/, '$1\n\n- `').replace(/(\S)\nReturns: /, '$1\n\nReturns: ')

/** What a library offers, from its type file. */
function libraryPage({ name, key, description, enabled }, manifest, dir) {
  const source = manifest.types ? readFileSync(path.join(dir, manifest.types), 'utf8') : null
  const types = source && readTypes(source)
  const state = enabled ? '' : `Installed, but not turned on here: \`crunes library enable ${key}\``
  const sections = types ? [...Map.groupBy(types.members, m => m.name)].map(([member, forms]) =>
    `## ${member}\n\n${forms.map(({ signature, description: text }) => [`\`\`\`ts\n${signature}\n\`\`\``, paragraph(text)].filter(Boolean).join('\n\n')).join('\n\n')}`) : []
  const whole = source === null ? 'This library has no type file. See its README.' : `\`\`\`ts\n${source.trim()}\n\`\`\``
  const use = types?.objects.length > 0 && `\`\`\`js\nimport { ${types.objects.join(', ')} } from '@lib/${name}'\n\`\`\``
  const raw = [`# @lib/${name}`, description, state, use, ...(types ? [types.description !== description && types.description, ...sections] : [whole])].filter(Boolean).join('\n\n')
  return {
    reference: `@lib/${name}`, title: `@lib/${name}`, description: `${description} (${key}${enabled ? '' : ', not turned on here'})`.trim(), words: '', template: false, raw, text: async () => raw,
    data: { name, key, enabled, description, ...(types ? { members: types.members } : { types: source }) },
  }
}

/** Installed packages: `{ kind, key, name, version, description, path, enabled }`. */
async function installedPackages(configRoot) {
  const registry = await loadRegistry()
  const config = loadConfig(configRoot)
  return ['plugin', 'library'].flatMap(kind => {
    const enabled = new Set(enabledKeys(config, listOf(kind)))
    return Object.entries(registry[listOf(kind)]).map(([key, { version, description = '', path: dir }]) =>
      ({ kind, key, name: shortName(key), version, description, path: dir, enabled: enabled.has(key) }))
  })
}

export const enabledPackages = async configRoot => (await installedPackages(configRoot)).filter(p => p.enabled)

/** Whether a folder is a knowledge base: its index.md says so with `knowledge_base`, as for the plugin of that name. */
function isBundle(dir) {
  const index = path.join(dir, 'index.md')
  return existsSync(index) && /^knowledge_base:/m.test(splitFrontMatter(readFileSync(index, 'utf8')).head ?? '')
}

/** `{ pages, folders, prefixes }` of everything here. What cannot be read is reported and left out. */
export async function openCatalog({ projectRoot, configRoot = projectRoot }) {
  const prefixes = new Map()
  const context = { projectRoot, configRoot, prefixes }
  const own = readBundle(OWN, '', context)
  const pages = [...own.pages]
  const inOrder = [...own.folders].sort((a, b) => OWN_FOLDERS.indexOf(a.reference) - OWN_FOLDERS.indexOf(b.reference))
  const folders = [...inOrder, { reference: '@lib', title: 'Libraries', description: 'What the installed libraries offer to runes, each imported by this name.' }]
  let packages = []
  try {
    packages = await installedPackages(configRoot)
  } catch (err) {
    output.warn(`Without the plugins and libraries of this project, because the config cannot be read: ${err.message}`)
  }
  const ownNames = new Set([...folders.map(f => f.reference), 'lib', 'crunes'])
  const pluginNames = packages.filter(p => p.kind === 'plugin' && p.enabled).map(p => p.name)
  for (const entry of packages) {
    if (entry.kind === 'plugin' && !entry.enabled) continue
    try {
      const manifest = await loadManifest(entry.path, entry.kind)
      if (entry.kind === 'library') pages.push(libraryPage(entry, manifest, entry.path))
      const dir = path.join(entry.path, 'docs')
      if (!entry.enabled || !isBundle(dir)) continue
      const taken = entry.kind === 'plugin' && (ownNames.has(entry.name) || pluginNames.filter(n => n === entry.name).length > 1)
      const prefix = entry.kind === 'library' ? `@lib/${entry.name}/` : `${taken ? entry.key : entry.name}/`
      const bundle = readBundle(dir, prefix, { ...context, owner: { key: entry.key, name: taken ? entry.key : entry.name, manifest, known: {} } })
      const root = bundle.folders.find(f => f.reference === prefix.slice(0, -1))
      root.description ||= entry.description
      pages.push(...bundle.pages)
      folders.push(...bundle.folders)
    } catch (err) {
      output.warn(`${entry.key} cannot be read: ${err.message}`)
    }
  }
  if (!pages.some(p => p.reference.startsWith('@lib/'))) folders.splice(folders.findIndex(f => f.reference === '@lib'), 1)
  const gone = new Set(await Promise.all(pages.map(async page => await isGone(page) && page)))
  return { pages: pages.filter(page => !gone.has(page)), folders, prefixes }
}

/** Whether a page is all about something this project does not have, so that nothing is left of it. */
async function isGone(page) {
  if (!page.template || !page.raw.trimStart().startsWith('{{#')) return false
  try {
    return await page.text() === ''
  } catch {
    return false // Whoever opens it is told why it cannot be filled in.
  }
}

export const folderOf = reference => reference.includes('/') ? reference.slice(0, reference.lastIndexOf('/')) : ''

/** The sections of a page as a reader gets them. */
export const readSections = async page => sectionsOf(await page.text()).map(section => ({ ...section, reference: `${page.reference}#${section.name}` }))

export const pageText = async page => shown(await page.text())

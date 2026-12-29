import { isGlobMatch } from '../shared/match.js'
import { closestMatch } from '../shared/closest-match.js'
import { folderOf, pageText, readSections } from './catalog.js'
import { prefixOf } from './markdown.js'

// A reference names a piece of the documentation, and its end says how much of it:
//   utils/          what is in a folder
//   utils/fs#       the outline of a page
//   utils/fs        the whole page
//   utils/fs#stat   one section; fs.stat is short for it
//   utils/fs#read*  every section that matches

const SHORT = /^([\w-]+)[.#]([^/#]*)$/

/** The long form: `fs.stat` is `utils/fs#stat`, and `globals.fetch` stands on the page that has it. */
function long(reference, { pages, prefixes }) {
  const clean = reference.replace(/^knowledge-base:([^/#]+)\/?/, (_, id) => prefixOf(id, prefixes)).replace(/^\.?\//, '').replace(/\.md(?=#|$)/, '').replace(/^lib\//, '@lib/')
  const [, name, part] = SHORT.exec(clean) ?? []
  if (name === 'globals') return `globals/*#${part}`
  const lib = /^(@lib\/[\w-]+)\.([^/#]+)$/.exec(clean)
  if (lib) return `${lib[1]}#${lib[2]}`
  return name && pages.some(p => p.reference === `utils/${name}`) ? `utils/${name}#${part}` : clean
}

const matches = (name, wanted) => isGlobMatch(name, [wanted])
/** `list` also finds `job.list`, when nothing is called just that. */
const pick = (sections, wanted) => {
  const exact = sections.filter(s => s.name === wanted)
  if (exact.length) return exact
  const found = sections.filter(s => matches(s.name, wanted))
  if (found.length) return found
  const loosely = sections.filter(s => matches(s.name.toLowerCase(), wanted.toLowerCase()))
  return loosely.length ? loosely : sections.filter(s => matches(s.name, `*.${wanted}`))
}

const meant = found => found ? ` Did you mean "${found}"?` : ''

const missing = (reference, message) => ({ reference, error: { code: 'NOT_FOUND', message } })

export const rowOf = ({ reference, title, description }) => ({ reference, title, description })

/** What was probably meant: something in the same folder, or of that name in another. */
function nearest(wanted, { pages, folders }) {
  const all = [...pages.map(p => p.reference), ...folders.map(f => f.reference)].filter(Boolean)
  const lastOf = reference => reference.slice(reference.lastIndexOf('/') + 1)
  const inFolder = all.filter(r => folderOf(r) === folderOf(wanted))
  const byName = (from, name) => name && from.find(r => lastOf(r) === name)
  return byName(all, lastOf(wanted)) ?? byName(inFolder, closestMatch(lastOf(wanted), inFolder.map(lastOf)))
}

/** What is directly in a folder: its folders, with a slash at the end, and its pages. */
export function contentsOf(reference, { pages, folders }) {
  const inside = item => item.reference !== reference && folderOf(item.reference) === reference
  return [
    ...folders.filter(inside).map(f => ({ ...rowOf(f), reference: `${f.reference}/` })),
    ...pages.filter(inside).map(page => ({ ...rowOf(page), page })),
  ]
}

/**
 * What a reference stands for: `{ reference, kind, … }`, or several when it holds a star, or one with
 * an `error`. Kinds are `folder`, `outline`, `page` and `section`.
 */
export async function resolve(given, catalog) {
  const reference = long(given, catalog)
  const [name, part] = reference.split(/#(.*)/s)
  const bare = name.replace(/\/$/, '')
  const folder = catalog.folders.find(f => f.reference === bare)
  const isFolder = !part && folder && (name.endsWith('/') || !catalog.pages.some(p => p.reference === bare))
  if (isFolder) return [{ ...folder, reference: bare ? `${bare}/` : '', kind: 'folder', items: contentsOf(bare, catalog) }]

  const pages = catalog.pages.filter(p => p.reference === bare || (bare.includes('*') && matches(p.reference, bare)))
  if (!pages.length) {
    return [missing(given, `There is nothing called "${given}".${meant(nearest(bare, catalog))} See: crunes docs list`)]
  }
  if (part === undefined) return Promise.all(pages.map(async page => ({ ...rowOf(page), kind: 'page', page, text: await pageText(page) })))
  if (part === '') return Promise.all(pages.map(async page => ({ ...rowOf(page), reference: `${page.reference}#`, kind: 'outline', page, items: (await readSections(page)).map(asRow) })))

  const found = []
  const names = []
  for (const page of pages) {
    const sections = await readSections(page)
    names.push(...sections.map(s => s.name))
    found.push(...pick(sections, part).map(section => ({ ...asRow(section), kind: 'section', page, name: section.name, text: section.text })))
  }
  if (found.length) return found
  const near = closestMatch(part, names)
  return [missing(given, `${pages.length === 1 ? pages[0].reference : bare} has no "${part}".${meant(near && (pages.length === 1 ? `${pages[0].reference}#${near}` : near))} See: crunes docs list ${pages.length === 1 ? pages[0].reference : folderOf(bare)}`)]
}

const asRow = ({ reference, heading, description }) => ({ reference, title: heading, description })

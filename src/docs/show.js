import { output } from '../shared/output.js'
import { openCatalog } from './catalog.js'
import { contentsOf, resolve, rowOf } from './references.js'

const json = value => process.stdout.write(JSON.stringify(value, null, 2) + '\n')

const rows = items => {
  const width = Math.min(36, Math.max(0, ...items.map(i => i.reference.length)))
  return items.map(({ reference, description }) => `  ${reference.padEnd(width)}  ${description}`.trimEnd()).join('\n')
}

/** The whole of it on one screen: each folder with what is in it, by name. */
function rootText({ items }, catalog) {
  const width = Math.max(...items.map(i => i.reference.length)) + 2
  const names = folder => contentsOf(folder.slice(0, -1), catalog).map(i => i.reference.slice(folder.length)).join(' ')
  return items.map(({ reference, description }) => [
    `${reference.padEnd(width)}${description}`, ...(reference.endsWith('/') ? [`${' '.repeat(width)}${names(reference)}`] : []),
  ].join('\n')).join('\n\n')
}

const FOOT = `Read any of these, several at once:  crunes docs read recipes/first-rune utils/fs# fs.stat
Find one by what it does:            crunes docs search read a file line by line
The runes of this project:           crunes docs rune`

function textOf(item, catalog) {
  if (item.kind === 'folder' && !item.reference) return `${rootText(item, catalog)}\n\n${FOOT}`
  const head = `--- ${item.reference}`
  if (item.kind === 'folder' || item.kind === 'outline') return `${head}\n${[item.description, rows(item.items)].filter(Boolean).join('\n\n')}`
  if (item.kind === 'section' && item.title !== item.name) return `${head}\n## ${item.title}\n\n${item.text}`
  return `${head}\n${item.text}`
}

const entryOf = ({ reference, title, description, text, items, error }) => error ? { reference, error }
  : { reference, title, description, ...(items && { items: items.map(rowOf) }), ...(text !== undefined && { text }) }

/** Print what each reference stands for. One that is unknown is reported, and the others are still given. */
export async function show(references, { format = 'text', projectRoot, configRoot, toData = item => [entryOf(item)] }) {
  const catalog = await openCatalog({ projectRoot, configRoot })
  const found = []
  for (const reference of references) {
    try {
      found.push(...await resolve(reference, catalog))
    } catch (err) {
      found.push({ reference, error: { code: 'FAILED', message: `"${reference}" cannot be filled in for this project: ${err.message}` } })
    }
  }
  const failed = found.filter(item => item.error)
  for (const { error } of failed) output.error(error.message)
  if (format === 'json') json(found.flatMap(item => item.error ? [entryOf(item)] : toData(item)))
  else if (failed.length < found.length) process.stdout.write(found.filter(item => !item.error).map(item => textOf(item, catalog)).join('\n\n') + '\n')
  if (failed.length) process.exit(1)
}

/**
 * The same pieces as data from the API: a group with its members, one member, or without a depth
 * only names and what they are for.
 */
export const apiData = groups => item => {
  const brief = ({ reference, title, description }) => ({ reference, name: title, description })
  if (item.items) return item.items.map(brief)
  const group = groups.find(g => g.name === item.page.reference.split('/').at(-1))
  if (!group) return [entryOf(item)]
  if (item.kind === 'page') return [{ reference: item.reference, ...group }]
  const members = group.members.filter(m => m.name === item.name).map(m => ({ reference: item.reference, ...m }))
  return members.length ? members : [entryOf(item)]
}

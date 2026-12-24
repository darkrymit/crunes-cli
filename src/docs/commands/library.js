import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { output } from '../../shared/output.js'
import { enabledKeys, loadConfig } from '../../core/config.js'
import { shortName } from '../../package/kinds.js'
import { loadManifest } from '../../package/manifest.js'
import { loadRegistry } from '../../package/registry.js'

/** The installed libraries, each with its type file, which is its documentation. */
async function readLibraries(configRoot) {
  const { libraries } = await loadRegistry()
  const enabled = new Set(enabledKeys(loadConfig(configRoot), 'libraries'))
  return Promise.all(Object.entries(libraries).map(async ([key, entry]) => {
    const library = { name: shortName(key), key, description: entry.description ?? '', enabled: enabled.has(key), types: null }
    try {
      const { types } = await loadManifest(entry.path, 'library')
      if (types) library.types = await readFile(path.join(entry.path, types), 'utf8')
    } catch (err) {
      output.warn(`${key} cannot be read: ${err.message}`)
    }
    return library
  }))
}

const state = ({ key, enabled }) => enabled ? key : `${key}, not turned on here: crunes library enable ${key}`

function format({ name, description, types, ...library }) {
  return [
    `@lib/${name}  (${state({ name, ...library })})`,
    ...(description ? [description] : []),
    '',
    types?.trim() ?? 'This library has no type file. See its README.',
  ].join('\n')
}

export async function handler({ names = [], format: outputFormat = 'text', configRoot = process.cwd() } = {}) {
  const all = await readLibraries(configRoot)
  const wanted = names.map(name => name.replace(/^@lib\//, ''))
  const unknown = wanted.filter(name => !all.some(library => library.name === name || library.key === name))
  for (const name of unknown) output.warn(`No library "${name}" is installed. See: crunes marketplace search ${name}`)
  const shown = wanted.length ? all.filter(library => wanted.includes(library.name) || wanted.includes(library.key)) : all

  if (outputFormat === 'json') process.stdout.write(JSON.stringify(shown, null, 2) + '\n')
  else if (wanted.length) shown.forEach(library => process.stdout.write(format(library) + '\n\n'))
  else if (!all.length) console.log('No libraries installed. See: crunes marketplace browse')
  else for (const library of all) console.log(`@lib/${library.name}  ${library.description}  (${state(library)})`)

  if (unknown.length) process.exit(1)
}

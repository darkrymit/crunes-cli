import { createHash } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import path from 'node:path'

function shortHash(str) {
  return createHash('sha1').update(str).digest('hex').slice(0, 8)
}

const KEY_MATERIALS = {
  'global-plugin':  ({ pluginId, name }) => `global-plugin|${pluginId}|${name}`,
  'local':          ({ projectId, name }) => `local|${projectId}|${name}`,
  'local-plugin':   ({ projectId, pluginId, name }) => `local-plugin|${projectId}|${pluginId}|${name}`,
}

export function storageKey(type, { projectId, pluginId, name }) {
  const materialFn = KEY_MATERIALS[type]
  if (!materialFn) throw new Error(`Unknown storage key type: ${type}`)
  return `${name}-${shortHash(materialFn({ projectId, pluginId, name }))}`
}

/** What `read(folder, pluginId)` finds in the folder of each plugin below `dir`, as one list. */
export async function ofEachPlugin(dir, read) {
  let entries
  try { entries = await readdir(dir, { withFileTypes: true }) } catch { return [] }
  const found = await Promise.all(entries.filter(e => e.isDirectory()).map(e => read(path.join(dir, e.name), e.name)))
  return found.flat()
}

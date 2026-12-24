import { loadConfig, enabledKeys } from '../../core/config.js'
import { getConfigPath, setEnabled } from '../../core/config-writer.js'
import { listOf, shortName } from '../kinds.js'
import { fail } from '../../shared/output.js'

function resolveEnabledKey(kind, nameOrKey, enabled) {
  if (nameOrKey.includes('@')) return nameOrKey
  const matches = enabled.filter(key => shortName(key) === nameOrKey)
  if (matches.length > 1) {
    throw new Error(`Ambiguous ${kind} "${nameOrKey}". Use the full key: ${matches.join(', ')}`)
  }
  return matches[0] ?? null
}

export async function handler({ kind = 'plugin', name, projectRoot, configRoot, global = false }) {
  try {
    const root = configRoot ?? projectRoot
    // Resolve against the merged set: a globally-enabled package is absent from
    // the project config, so the raw project file alone would not find it.
    const key = resolveEnabledKey(kind, name, enabledKeys(loadConfig(root), listOf(kind)))
    if (!key) throw new Error(`The ${kind} "${name}" is not enabled.`)
    await setEnabled(getConfigPath({ configRoot: root, global }), listOf(kind), key, false)
    console.log(`${kind === 'library' ? 'Library' : 'Plugin'} "${key}" disabled${global ? ' globally' : ' for this project'}.`)
  } catch (err) {
    fail(err.message)
  }
}

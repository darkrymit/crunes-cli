import { loadConfig, enabledKeys } from '../../core/config.js'
import { getConfigPath, setEnabled } from '../../core/config-writer.js'
import { listOf, shortName } from '../kinds.js'
import { fail, output } from '../../shared/output.js'

function resolveEnabledKey(kind, nameOrKey, enabled) {
  if (nameOrKey.includes('@')) return nameOrKey
  const matches = enabled.filter(key => shortName(key) === nameOrKey)
  if (matches.length > 1) {
    throw new Error(`Ambiguous ${kind} "${nameOrKey}". Use the full key: ${matches.join(', ')}`)
  }
  return matches[0] ?? null
}

export async function handler({ kind = 'plugin', name, names, projectRoot, configRoot, global = false }) {
  const list = names?.length ? names : (name ? [name] : [])
  const root = configRoot ?? projectRoot
  const configPath = getConfigPath({ configRoot: root, global })
  let failed = 0

  for (const target of list) {
    try {
      // Resolve against the merged set: a globally-enabled package is absent from
      // the project config, so the raw project file alone would not find it.
      const key = resolveEnabledKey(kind, target, enabledKeys(loadConfig(root), listOf(kind)))
      if (!key) throw new Error(`The ${kind} "${target}" is not enabled.`)
      await setEnabled(configPath, listOf(kind), key, false)
      console.log(`${kind === 'library' ? 'Library' : 'Plugin'} "${key}" disabled${global ? ' globally' : ' for this project'}.`)
    } catch (err) {
      if (list.length === 1) fail(err.message)
      output.error(err.message)
      failed++
    }
  }

  if (failed > 0) process.exit(1)
}

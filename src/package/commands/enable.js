import { loadRegistry, resolvePackageKey } from '../registry.js'
import { getConfigPath, setEnabled } from '../../core/config-writer.js'
import { listOf } from '../kinds.js'
import { fail, output } from '../../shared/output.js'

export async function handler({ kind = 'plugin', name, names, projectRoot, configRoot, global = false }) {
  const list = names?.length ? names : (name ? [name] : [])
  const registry = await loadRegistry()
  const configPath = getConfigPath({ configRoot: configRoot ?? projectRoot, global })
  let failed = 0

  for (const target of list) {
    try {
      const key = resolvePackageKey(target, registry, kind)
      if (!key) throw new Error(`The ${kind} "${target}" is not installed. Run: crunes ${kind} list`)
      await setEnabled(configPath, listOf(kind), key, true)
      console.log(`${kind === 'library' ? 'Library' : 'Plugin'} "${key}" enabled${global ? ' globally' : ''}.`)
    } catch (err) {
      if (list.length === 1) fail(err.message)
      output.error(err.message)
      failed++
    }
  }

  if (failed > 0) process.exit(1)
}

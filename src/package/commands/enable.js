import { loadRegistry, resolvePackageKey } from '../registry.js'
import { getConfigPath, setEnabled } from '../../core/config-writer.js'
import { listOf } from '../kinds.js'
import { fail } from '../../shared/output.js'

export async function handler({ kind = 'plugin', name, projectRoot, configRoot, global = false }) {
  try {
    const key = resolvePackageKey(name, await loadRegistry(), kind)
    if (!key) throw new Error(`The ${kind} "${name}" is not installed. Run: crunes ${kind} list`)
    await setEnabled(getConfigPath({ configRoot: configRoot ?? projectRoot, global }), listOf(kind), key, true)
    console.log(`${kind === 'library' ? 'Library' : 'Plugin'} "${key}" enabled${global ? ' globally' : ''}.`)
  } catch (err) {
    fail(err.message)
  }
}

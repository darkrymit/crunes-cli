import { loadRegistry } from '../registry.js'
import { enabledPluginKeys, loadConfig, PLUGIN_LAYERS } from '../../core/config.js'
import { loadPluginJson } from '../manifest.js'
import { isNativeRune } from '../native.js'

export async function handler({ format = 'md', projectRoot = process.cwd() } = {}) {
  const registry = await loadRegistry()
  const plugins = Object.entries(registry.plugins ?? {})

  if (plugins.length === 0) {
    console.log('No plugins installed.')
    return
  }

  if (format === 'json') {
    console.log(JSON.stringify(registry.plugins, null, 2))
    return
  }

  const enabledIn = new Map()
  try {
    const config = loadConfig(projectRoot)
    for (const key of enabledPluginKeys(config)) enabledIn.set(key, config[PLUGIN_LAYERS][key])
  } catch {
    // Non-fatal if config fails to load
  }

  for (const [key, entry] of plugins) {
    let hasNative = false
    let extension = null
    try {
      if (entry.path) {
        const pj = await loadPluginJson(entry.path)
        extension = pj.extension?.name ?? null
        hasNative = Object.values(pj.runes ?? {}).some(r => isNativeRune(r))
      }
    } catch {
      // ignore
    }
    const tags = []
    if (enabledIn.has(key)) tags.push(`[enabled: ${enabledIn.get(key)}]`)
    if (hasNative) tags.push('(native runes)')
    if (extension) tags.push(`(extension: ${extension})`)
    const tagStr = tags.length ? ` ${tags.join(' ')}` : ''
    console.log(`${key}  v${entry.version}${tagStr}`)
  }
}

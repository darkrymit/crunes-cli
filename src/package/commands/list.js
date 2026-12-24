import { loadRegistry } from '../registry.js'
import { enabledKeys, loadConfig, ENABLED_IN } from '../../core/config.js'
import { loadManifest } from '../manifest.js'
import { trustOf } from '../trust.js'
import { listOf } from '../kinds.js'

const TRUST = { trusted: '(native code: trusted)', untrusted: '(native code: not trusted)', changed: '(native code: changed since trusted)' }

export async function handler({ kind = 'plugin', format = 'text', projectRoot = process.cwd() } = {}) {
  const list = listOf(kind)
  const installed = (await loadRegistry())[list]

  if (format === 'json') {
    console.log(JSON.stringify(installed, null, 2))
    return
  }
  if (Object.keys(installed).length === 0) {
    console.log(`No ${list} installed.`)
    return
  }

  let layers = {}
  let enabled = []
  try {
    const config = loadConfig(projectRoot)
    enabled = enabledKeys(config, list)
    layers = config[ENABLED_IN][list]
  } catch {
    // Non-fatal if config fails to load
  }

  for (const [key, entry] of Object.entries(installed)) {
    const tags = enabled.includes(key) ? [`[enabled: ${layers[key]}]`] : []
    try {
      const trust = trustOf(entry, await loadManifest(entry.path, kind))
      if (trust) tags.push(TRUST[trust.state])
    } catch {
      tags.push('(cannot be read)')
    }
    console.log([`${key}  v${entry.version}`, ...tags].join(' '))
  }
}

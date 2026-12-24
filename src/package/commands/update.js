import { output } from '../../shared/output.js'
import { loadRegistry, resolvePackageKey } from '../registry.js'
import { resolveFromMarketplace } from '../../marketplace/marketplace.js'
import { installPackage } from '../install.js'
import { listOf, shortName } from '../kinds.js'
import { reportInstalled } from './install.js'

export async function handler({ kind = 'plugin', name, projectRoot, configRoot }) {
  const registry = await loadRegistry()
  const installed = registry[listOf(kind)]

  let keys = Object.keys(installed)
  if (name) {
    const key = resolvePackageKey(name, registry, kind)
    if (!installed[key]) {
      output.cancel(`The ${kind} "${name}" is not installed. Run: crunes ${kind} list`)
      process.exit(1)
    }
    keys = [key]
  }
  if (keys.length === 0) {
    console.log(`No ${listOf(kind)} installed.`)
    return
  }

  output.intro(name ? `Updating ${name}…` : `Updating all ${listOf(kind)}…`)
  for (const key of keys) {
    try {
      const { resolvedSource, ...offered } = await resolveFromMarketplace(key.slice(0, key.indexOf('@')), shortName(key), kind)
      const result = await installPackage(resolvedSource, configRoot ?? projectRoot, offered, { enable: false })
      if (result.installed) reportInstalled(kind, result, what => output.log.success(`Updated ${what}`))
      else output.log.warn(`Update of ${key} cancelled.`)
    } catch (err) {
      output.log.error(`Failed to update ${key}: ${err.message}`)
    }
  }
  output.outro('Done.')
}

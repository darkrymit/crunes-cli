import { fail, output } from '../../shared/output.js'
import { loadRegistry, resolvePackageKey } from '../registry.js'
import { resolveFromMarketplace } from '../../marketplace/marketplace.js'
import { installPackage } from '../install.js'
import { listOf, shortName } from '../kinds.js'
import { reportInstalled } from './install.js'

export async function handler({ kind = 'plugin', name, names, projectRoot, configRoot }) {
  const registry = await loadRegistry()
  const installed = registry[listOf(kind)]
  const requested = names?.length ? names : (name ? [name] : [])

  let keys = Object.keys(installed)
  if (requested.length > 0) {
    keys = []
    for (const target of requested) {
      const key = resolvePackageKey(target, registry, kind)
      if (!installed[key]) {
        fail(`The ${kind} "${target}" is not installed. Run: crunes ${kind} list`)
      }
      if (!keys.includes(key)) keys.push(key)
    }
  }
  if (keys.length === 0) {
    console.log(`No ${listOf(kind)} installed.`)
    return
  }

  output.intro(requested.length > 0 ? `Updating ${requested.join(', ')}…` : `Updating all ${listOf(kind)}…`)
  let failed = 0
  for (const key of keys) {
    try {
      const { resolvedSource, ...offered } = await resolveFromMarketplace(key.slice(0, key.indexOf('@')), shortName(key), kind)
      const result = await installPackage(resolvedSource, configRoot ?? projectRoot, offered, { enable: false })
      if (result.installed) reportInstalled(kind, result, what => output.log.success(`Updated ${what}`))
      else output.log.warn(`Update of ${key} cancelled.`)
    } catch (err) {
      output.log.error(`Failed to update ${key}: ${err.message}`)
      failed++
    }
  }
  output.outro('Done.')
  if (failed > 0) process.exit(1)
}

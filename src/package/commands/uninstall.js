import * as p from '@clack/prompts'
import { fail, output } from '../../shared/output.js'
import { loadRegistry, resolvePackageKey } from '../registry.js'
import { uninstallPackage } from '../install.js'

export async function handler({ kind = 'plugin', name, names, yes, projectRoot, configRoot, global = false }) {
  const list = names?.length ? names : (name ? [name] : [])
  let failed = 0

  for (const target of list) {
    let key
    try {
      key = resolvePackageKey(target, await loadRegistry(), kind)
      if (!key) throw new Error(`The ${kind} "${target}" is not installed. Run: crunes ${kind} list`)
    } catch (err) {
      if (list.length === 1) fail(err.message)
      output.error(err.message)
      failed++
      continue
    }

    if (!yes) {
      const confirm = await p.confirm({ message: `Uninstall ${kind} "${key}"?` })
      if (p.isCancel(confirm) || !confirm) {
        if (list.length === 1) {
          output.cancel('Cancelled.')
          process.exit(0)
        }
        output.warn(`Skipped ${key}.`)
        continue
      }
    }

    try {
      await uninstallPackage(kind, key, configRoot ?? projectRoot, { global })
      if (list.length === 1) output.outro(`Uninstalled ${key}`)
      else output.success(`Uninstalled ${key}`)
    } catch (err) {
      if (list.length === 1) fail(err.message)
      output.error(`Failed to uninstall ${key}: ${err.message}`)
      failed++
    }
  }

  if (failed > 0) process.exit(1)
}

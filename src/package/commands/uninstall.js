import * as p from '@clack/prompts'
import { output } from '../../shared/output.js'
import { loadRegistry, resolvePackageKey } from '../registry.js'
import { uninstallPackage } from '../install.js'

export async function handler({ kind = 'plugin', name, yes, projectRoot, configRoot, global = false }) {
  let key
  try {
    key = resolvePackageKey(name, await loadRegistry(), kind)
    if (!key) throw new Error(`The ${kind} "${name}" is not installed. Run: crunes ${kind} list`)
  } catch (err) {
    output.cancel(`Error: ${err.message}`)
    process.exit(1)
  }

  if (!yes) {
    const confirm = await p.confirm({ message: `Uninstall ${kind} "${key}"?` })
    if (p.isCancel(confirm) || !confirm) {
      output.cancel('Cancelled.')
      process.exit(0)
    }
  }

  try {
    await uninstallPackage(kind, key, configRoot ?? projectRoot, { global })
    output.outro(`Uninstalled ${key}`)
  } catch (err) {
    output.cancel(`Failed: ${err.message}`)
    process.exit(1)
  }
}

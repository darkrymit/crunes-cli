import * as p from '@clack/prompts'
import { loadRegistry, resolvePackageKey } from '../registry.js'
import { loadManifest } from '../manifest.js'
import { describeNativeCode, recordTrust, trustOf } from '../trust.js'
import { listOf } from '../kinds.js'
import { fail } from '../../shared/output.js'

export async function handler({ kind = 'plugin', name, yes = false }) {
  try {
    const registry = await loadRegistry()
    const key = resolvePackageKey(name, registry, kind)
    const entry = key && registry[listOf(kind)][key]
    if (!entry) throw new Error(`The ${kind} "${name}" is not installed. Run: crunes ${kind} list`)
    const manifest = await loadManifest(entry.path, kind)

    const trust = trustOf(entry, manifest)
    if (!trust) {
      console.log(`Nothing to trust: all of "${key}" runs in the sandbox.`)
      return
    }
    console.log(`${key} — ${trust.state === 'changed' ? `CHANGED since you trusted it: ${trust.changed.join(', ')}` : trust.state}`)
    console.log('This code runs outside the sandbox, with your full access.\n')
    console.log(describeNativeCode(entry.path, manifest))
    if (trust.state === 'trusted') {
      console.log('Already trusted as it is.')
      return
    }

    if (!yes) {
      if (!process.stdout.isTTY) {
        throw new Error(`Trusting code with your full access is a decision to make after reading it. Run this in a terminal, or pass -y (crunes -y ${kind} trust …) once you have reviewed it.`)
      }
      const answer = await p.confirm({ message: 'Trust this code to run with your full access?' })
      if (p.isCancel(answer) || answer !== true) {
        console.log('Not trusted.')
        return
      }
    }
    await recordTrust(kind, key, manifest)
    console.log(`Trusted ${key}. When any of these files changes, it needs trusting again.`)
  } catch (err) {
    fail(err.message)
  }
}

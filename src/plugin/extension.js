import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { enabledPluginKeys, loadConfig } from '../core/config.js'
import { loadPluginJson } from './manifest.js'
import { loadRegistry, saveRegistry } from './registry.js'
import { shortPluginName } from './native.js'

/** The file of one half of an extension, `host` or `sandbox`; null for a half it does not have. */
export function extensionFile(pluginDir, extension, half) {
  return extension[half] == null ? null : path.join(pluginDir, extension[half])
}

/**
 * What trust is granted to: the host half, which runs with the user's full access. The sandbox half
 * can do no more than a rune, so a change to it needs no new trust.
 */
export function extensionDigest(pluginDir, extension) {
  const hash = createHash('sha256').update(JSON.stringify({ name: extension.name, host: extension.host }))
  try { hash.update(readFileSync(extensionFile(pluginDir, extension, 'host'))) } catch { hash.update('missing') }
  return hash.digest('hex')
}

/** 'trusted', 'untrusted' (never trusted), or 'changed' (trusted, but not in this form). */
export function extensionTrustState(registryEntry, extension) {
  const trusted = registryEntry?.trustedExtension
  if (!trusted) return 'untrusted'
  return trusted.digest === extensionDigest(registryEntry.path, extension) ? 'trusted' : 'changed'
}

export async function recordExtensionTrust(pluginKey, digest) {
  const registry = await loadRegistry()
  const entry = registry.plugins?.[pluginKey]
  if (!entry) throw new Error(`Plugin "${pluginKey}" is not installed`)
  entry.trustedExtension = { digest, at: new Date().toISOString() }
  await saveRegistry(registry)
}

/** The refusal for an extension that has not been trusted in its current form. */
export function untrustedExtensionError({ pluginKey, name }, state) {
  const why = state === 'changed'
    ? 'has changed since it was trusted.'
    : 'runs outside the sandbox, with your full access, and has not been trusted.'
  return new Error(
    `The extension "${name}" of the plugin "${pluginKey}" ${why}\n` +
    `Review it and trust it with: crunes plugin trust ${shortPluginName(pluginKey)}`
  )
}

/**
 * The extensions of all installed plugins, with whether the config in `configDir` turns them on.
 * A plugin whose manifest cannot be read has none; other commands report it.
 */
export async function installedExtensions(configDir) {
  const registry = await loadRegistry()
  const enabled = new Set(enabledPluginKeys(loadConfig(configDir)))
  const found = await Promise.all(Object.entries(registry.plugins ?? {}).map(async ([pluginKey, entry]) => {
    const manifest = await loadPluginJson(entry.path).catch(() => null)
    const extension = manifest?.extension
    return extension && { name: extension.name, pluginKey, entry, extension, enabled: enabled.has(pluginKey) }
  }))
  return found.filter(Boolean)
}

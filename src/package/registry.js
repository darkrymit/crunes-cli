import fs from 'node:fs/promises'
import path from 'node:path'
import { getPackagesJsonPath } from '../store/index.js'
import { listOf, shortName } from './kinds.js'

const EMPTY_REGISTRY = { format: '1', plugins: {}, libraries: {} }

/** What is installed on this computer: `plugins` and `libraries`, each by `<marketplace>@<name>`. */
export async function loadRegistry() {
  try {
    return { ...structuredClone(EMPTY_REGISTRY), ...JSON.parse(await fs.readFile(getPackagesJsonPath(), 'utf8')) }
  } catch (err) {
    if (err.code === 'ENOENT') return structuredClone(EMPTY_REGISTRY)
    throw err
  }
}

export async function saveRegistry(data) {
  const jsonPath = getPackagesJsonPath()
  const tmp = jsonPath + '.tmp'
  await fs.mkdir(path.dirname(jsonPath), { recursive: true })
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8')
  await fs.rename(tmp, jsonPath)
}

export async function registerPackage(kind, entry) {
  const registry = await loadRegistry()
  const packages = registry[listOf(kind)]
  const key = `${entry.marketplaceName}@${entry.name}`
  packages[key] = {
    // Trust survives an update: it is pinned to what was reviewed, so changed code is refused anyway.
    ...(packages[key]?.trusted && { trusted: packages[key].trusted }),
    version:              entry.version,
    ...(entry.description && { description: entry.description }),
    path:                 entry.path,
    cacheDir:             entry.cacheDir ?? entry.path,
    local:                entry.local ?? false,
    installedAt:          new Date().toISOString(),
    consentedPermissions: entry.consentedPermissions ?? {},
  }
  await saveRegistry(registry)
}

export async function removePackage(kind, key) {
  const registry = await loadRegistry()
  delete registry[listOf(kind)][key]
  await saveRegistry(registry)
}

/**
 * Resolves a bare package name or fully-qualified "marketplace@name" key.
 * Returns the full key, or null if not found.
 * Throws if the name is ambiguous (matches multiple installed packages).
 */
export function resolvePackageKey(nameOrKey, registry, kind = 'plugin') {
  if (nameOrKey.includes('@')) return nameOrKey
  const matches = Object.keys(registry[listOf(kind)] ?? {}).filter(key => shortName(key) === nameOrKey)
  if (matches.length > 1)
    throw new Error(`Ambiguous ${kind} "${nameOrKey}". Use the full key: ${matches.join(', ')}`)
  return matches[0] ?? null
}

/**
 * Resolves a bare plugin name scoped to the project's enabled plugins first.
 * A fully-qualified "marketplace@plugin" key is returned unchanged.
 * Throws if 2+ enabled plugins share the bare name, or if the name isn't
 * enabled in this project but exists globally (names the real candidates).
 * Returns null if the name doesn't exist anywhere.
 */
export function resolvePluginKeyScoped(nameOrKey, registry, enabledPlugins) {
  if (nameOrKey.includes('@')) return nameOrKey

  const allMatches = Object.keys(registry.plugins ?? {}).filter(key => shortName(key) === nameOrKey)
  const scopedMatches = allMatches.filter(key => enabledPlugins.includes(key))

  if (scopedMatches.length === 1) return scopedMatches[0]

  if (scopedMatches.length > 1) {
    throw new Error(`Ambiguous plugin "${nameOrKey}". Use the full key: ${scopedMatches.join(', ')}`)
  }

  if (allMatches.length === 0) return null

  throw new Error(
    `Plugin "${nameOrKey}" is not enabled in this project (installed as ${allMatches.join(', ')}). ` +
    `Run: crunes plugin enable ${allMatches.length === 1 ? allMatches[0] : '<one of the above>'}`
  )
}

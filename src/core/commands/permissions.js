import { getConfigPath, readRawConfig } from '../config-writer.js'
import { enabledKeys, loadConfig } from '../config.js'
import { blockOf, scopedPermissions } from '../rune-entry.js'
import { fail, output } from '../../shared/output.js'
import { grantWarnings } from '../../rune/permissions/grant-advice.js'
import { computeEffectivePermissions, normalizePattern } from '../../rune/permissions/permissions.js'
import { loadRegistry } from '../../package/registry.js'
import { loadManifest } from '../../package/manifest.js'
import { shortName } from '../../package/kinds.js'
import { isNativeRune } from '../../package/trust.js'
import { grantKey, resolvePluginRune, resolveRuneFromPlugins } from '../../rune/resolver.js'
import { assertLayer, assertRuneExists, readLayerForWrite, save } from './config.js'

const isObject = v => v != null && typeof v === 'object' && !Array.isArray(v)

/** Whether permission changes through the CLI are locked by env or global config. */
export function isPermissionsLocked() {
  if (process.env.CRUNES_LOCK_PERMISSIONS === '1') {
    return { locked: true, reason: 'CRUNES_LOCK_PERMISSIONS=1' }
  }
  const globalPath = getConfigPath({ layer: 'global' })
  const raw = readRawConfig(globalPath)
  if (raw?.settings?.lockPermissions === true) {
    return { locked: true, reason: `settings.lockPermissions in ${globalPath}` }
  }
  return { locked: false, reason: null }
}

export function assertPermissionsUnlocked() {
  const { locked, reason } = isPermissionsLocked()
  if (!locked) return
  const globalPath = getConfigPath({ layer: 'global' })
  fail(
    `Permissions are locked (${reason}). Edit ${globalPath} directly or unset CRUNES_LOCK_PERMISSIONS to change them.`,
    { code: 'PERMISSIONS_LOCKED' },
  )
}

function objectTouchesPermissions(val) {
  if (!isObject(val)) return false
  for (const [k, v] of Object.entries(val)) {
    if (k === 'permissions' || k === 'lockPermissions') return true
    if (isObject(v) && objectTouchesPermissions(v)) return true
  }
  return false
}

/** True when a dotted `config set|unset` path or value would alter permissions or the lock itself. */
export function isLockedConfigPath(dotPath, value) {
  const parts = String(dotPath ?? '').split('.')
  if (parts[0] === 'settings' && (parts.length === 1 || parts[1] === 'lockPermissions')) return true
  if (parts.includes('permissions')) return true
  return objectTouchesPermissions(value)
}

function findMatchIndex(list, grant) {
  const exact = list.indexOf(grant)
  if (exact !== -1) return exact
  const want = normalizePattern(grant)
  return list.findIndex(existing => normalizePattern(existing) === want)
}

export async function modifyPermissionsHandler({
  rune,
  grants,
  kind,
  remove = false,
  repl = false,
  layer = 'project',
  configRoot = process.cwd(),
}) {
  assertPermissionsUnlocked()
  assertLayer(layer)
  const list = Array.isArray(grants) ? grants : [grants]
  if (list.length === 0) fail('Provide at least one permission grant.', { status: 2 })

  const { filePath, raw } = readLayerForWrite(configRoot, layer)
  await assertRuneExists(rune, configRoot)
  const block = repl ? 'repl' : 'run'

  if (remove) {
    const perms = raw.runes?.[rune]?.[block]?.permissions
    const targetKey = perms && (kind in perms ? kind : (`${kind}+` in perms ? `${kind}+` : null))
    if (!targetKey || !Array.isArray(perms[targetKey])) {
      fail(`No ${kind} permissions for "${rune}.${block}" in ${layer} (${filePath}). Check: crunes permissions show ${rune}`)
    }
    const missing = []
    const removed = []
    const next = [...perms[targetKey]]
    for (const grant of list) {
      const idx = findMatchIndex(next, grant)
      if (idx === -1) missing.push(grant)
      else removed.push(next.splice(idx, 1)[0])
    }
    if (missing.length > 0) {
      fail(
        `Not found in ${rune}.${block} ${targetKey} (${layer}): ${missing.map(g => `"${g}"`).join(', ')}. Check: crunes permissions show ${rune}`,
      )
    }
    if (next.length === 0 && targetKey.endsWith('+')) delete perms[targetKey]
    else perms[targetKey] = next
    await save({ filePath, raw, configRoot })
    output.success(`Removed ${removed.map(g => `"${g}"`).join(', ')} from ${rune}.${block} ${targetKey} in ${layer} (${filePath})`)
    return
  }

  raw.runes ??= {}
  raw.runes[rune] ??= {}
  const entry = raw.runes[rune]
  if (typeof entry[block] === 'string') {
    entry[block] = { command: entry[block] }
  }
  entry[block] ??= {}
  entry[block].permissions ??= {}
  const perms = entry[block].permissions
  // Extend what is inherited — a plain list would replace the grants a plugin ships.
  const targetKey = kind in perms ? kind : `${kind}+`
  perms[targetKey] ??= []
  for (const grant of list) {
    if (!perms[targetKey].includes(grant)) perms[targetKey].push(grant)
    // Drop a matching opposite removal in the same layer so config stays clean.
    const minusKey = `${kind}-`
    if (Array.isArray(perms[minusKey])) {
      const idx = findMatchIndex(perms[minusKey], grant)
      if (idx !== -1) perms[minusKey].splice(idx, 1)
      if (perms[minusKey].length === 0) delete perms[minusKey]
    }
  }
  await save({ filePath, raw, configRoot })
  output.success(`Added ${targetKey} ${list.map(g => `"${g}"`).join(', ')} to ${rune}.${block} in ${layer} (${filePath})`)
  const { libraries } = await loadRegistry()
  const libNames = Object.keys(libraries).map(shortName)
  for (const grant of list) {
    for (const warning of grantWarnings(grant, kind, libNames)) output.warn(warning)
  }
}

async function resolveRunePermissions(config, key, lifecycle) {
  const entry = config.runes?.[key]
  const match = await resolvePluginRune(config, entry?.plugin ?? key)
    ?? (entry ? null : await resolveRuneFromPlugins(config, key).catch(() => null))

  if (match) {
    const pluginJson = match.pluginJson ?? await loadManifest(match.pluginDir)
    const pluginRune = pluginJson.runes?.[match.runeKey]
    if (!pluginRune) return null
    const fullKey = `${match.pluginKey}:${match.runeKey}`
    const overrideEntry = entry ?? config.runes?.[fullKey]
    if (lifecycle === 'run' && isNativeRune(pluginRune)) {
      return { key: entry ? key : fullKey, lifecycle, native: true, allow: [], deny: [] }
    }
    const pluginPerms = scopedPermissions(pluginRune)
    const projectPerms = overrideEntry ? scopedPermissions(overrideEntry) : null
    const vars = { ...(pluginRune.vars ?? {}), ...(overrideEntry?.vars ?? {}) }
    const eff = computeEffectivePermissions(pluginPerms, projectPerms, lifecycle, vars)
    return { key: entry ? key : fullKey, lifecycle, native: false, allow: eff.allow, deny: eff.deny }
  }

  if (!entry) return null
  const blk = blockOf(entry, lifecycle)
  if (!blk) return { key, lifecycle, native: false, allow: [], deny: [] }
  const native = lifecycle === 'run' && isNativeRune(entry)
  if (native) return { key, lifecycle, native: true, allow: [], deny: [] }
  const eff = computeEffectivePermissions(null, scopedPermissions(entry), lifecycle, entry.vars ?? {})
  return { key, lifecycle, native: false, allow: eff.allow, deny: eff.deny }
}

async function collectAllPermissions(config, lifecycle) {
  const items = []
  const seen = new Set()
  for (const key of Object.keys(config.runes ?? {})) {
    if (/@[^:]+:/.test(key)) continue // plugin override entry; shown with its plugin rune below
    const item = await resolveRunePermissions(config, key, lifecycle)
    if (item) { items.push(item); seen.add(item.key) }
  }
  const enabledPlugins = enabledKeys(config)
  if (enabledPlugins.length > 0) {
    let registry
    try { registry = await loadRegistry() } catch { registry = { plugins: {} } }
    for (const pluginKey of enabledPlugins) {
      const regEntry = registry.plugins?.[pluginKey]
      if (!regEntry) continue
      let pluginJson
      try { pluginJson = await loadManifest(regEntry.path) } catch { continue }
      for (const runeKey of Object.keys(pluginJson.runes ?? {})) {
        const fullKey = `${pluginKey}:${runeKey}`
        if (seen.has(fullKey)) continue
        const item = await resolveRunePermissions(config, fullKey, lifecycle)
        if (item) { items.push(item); seen.add(item.key) }
      }
    }
  }
  return items
}

function formatItemText(item) {
  const header = `${item.key} (${item.lifecycle})`
  if (item.native) return `${header}\n  native (unrestricted)`
  const allow = item.allow.length ? item.allow.join(', ') : '(none)'
  const deny = item.deny.length ? item.deny.join(', ') : '(none)'
  const lines = [header, `  allow: ${allow}`]
  if (item.deny.length > 0) lines.push(`  deny:  ${deny}`)
  return lines.join('\n')
}

export async function showPermissionsHandler({
  rune,
  repl = false,
  layer,
  format = 'text',
  configRoot = process.cwd(),
}) {
  assertLayer(layer)
  const lifecycle = repl ? 'repl' : 'run'

  if (layer) {
    const filePath = getConfigPath({ configRoot, layer })
    const raw = readRawConfig(filePath)
    if (!raw) fail(`No ${layer} config found at ${filePath}.`, { code: 'NOT_FOUND' })
    const runes = raw.runes ?? {}
    const keys = rune ? [rune] : Object.keys(runes)
    const items = keys.map(k => ({
      key: k,
      layer,
      lifecycle,
      permissions: runes[k]?.[lifecycle]?.permissions ?? {},
    }))
    if (rune && !runes[rune]) fail(`No "${rune}" entry in ${layer} config (${filePath}).`, { code: 'NOT_FOUND' })
    if (format === 'json') {
      process.stdout.write(JSON.stringify(rune ? items[0] : items, null, 2) + '\n')
      return
    }
    if (items.length === 0) {
      process.stdout.write(`No rune permission overrides in ${layer} (${filePath}).\n`)
      return
    }
    const out = items.map(item => {
      const entries = Object.entries(item.permissions)
      const body = entries.length
        ? entries.map(([k, v]) => `  ${k}: ${Array.isArray(v) && v.length ? v.join(', ') : '(none)'}`).join('\n')
        : '  (none)'
      return `${item.key} (${item.lifecycle}, ${layer})\n${body}`
    })
    process.stdout.write(out.join('\n\n') + '\n')
    return
  }

  const config = loadConfig(configRoot)
  if (rune) {
    const resolvedKey = await grantKey(config, rune)
    const item = await resolveRunePermissions(config, rune, lifecycle)
      ?? await resolveRunePermissions(config, resolvedKey, lifecycle)
    if (!item) fail(`Unknown rune "${rune}". See: crunes list`, { code: 'NOT_FOUND' })
    if (format === 'json') {
      process.stdout.write(JSON.stringify(item, null, 2) + '\n')
      return
    }
    process.stdout.write(formatItemText(item) + '\n')
    return
  }

  const items = await collectAllPermissions(config, lifecycle)
  if (format === 'json') {
    process.stdout.write(JSON.stringify(items, null, 2) + '\n')
    return
  }
  if (items.length === 0) {
    process.stdout.write('No runes configured.\n')
    return
  }
  process.stdout.write(items.map(formatItemText).join('\n\n') + '\n')
}

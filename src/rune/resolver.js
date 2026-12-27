import { join } from 'node:path'
import { loadRegistry, resolvePluginKeyScoped } from '../package/registry.js'
import { assertTrusted, isNativeRune } from '../package/trust.js'
import { neededLibraries } from '../package/kinds.js'
import { loadManifest } from '../package/manifest.js'
import { computeEffectivePermissions } from './permissions/permissions.js'
import { warnPermissionMistakes } from './permissions/grant-advice.js'
import { enterCall } from './call-chain.js'
import { enabledKeys, getRune } from '../core/config.js'
import { getLocalBase, getStorePath } from '../store/index.js'
import { describeRunBlock, runRunBlock } from './native/run-block.js'
import { scopedPermissions, blockModule, blockOf } from '../core/rune-entry.js'
import { overlay } from '../core/extend.js'
import { expandVars } from '../core/placeholders.js'
import { checkedSection } from '../shared/section.js'

export { getRune }

/** Which config layers a lookup consulted, for "Unknown key" diagnostics. */
export function describeConfigLayers(configDir) {
  return [
    `project config (${configDir})`,
    'enabled plugins',
    process.env.CRUNES_NO_GLOBAL === '1'
      ? 'global config (skipped: CRUNES_NO_GLOBAL=1)'
      : `global config (${join(getStorePath(), 'config.json')})`,
  ].join(', ')
}

export async function resolvePluginRune(config, key) {
  const colonIdx = key.indexOf(':')
  if (colonIdx === -1) return null

  const enabledPlugins = enabledKeys(config)
  if (enabledPlugins.length === 0) return null

  const pluginPart = key.slice(0, colonIdx)
  const runeKey    = key.slice(colonIdx + 1)

  let registry
  try {
    registry = await loadRegistry()
  } catch {
    return null
  }

  const pluginKey = resolvePluginKeyScoped(pluginPart, registry, enabledPlugins)
  if (!pluginKey) return null

  if (!enabledPlugins.includes(pluginKey)) return null

  const entry = registry.plugins?.[pluginKey]
  if (!entry) return null

  return { pluginKey, runeKey, pluginDir: entry.path, pluginCacheDir: entry.cacheDir ?? entry.path }
}

export async function resolveRuneFromPlugins(config, runeKey) {
  const enabledPlugins = enabledKeys(config)
  if (enabledPlugins.length === 0) return null

  let registry
  try { registry = await loadRegistry() } catch { return null }

  const matches = []
  for (const pluginKey of enabledPlugins) {
    const entry = registry.plugins?.[pluginKey]
    if (!entry) continue
    let pluginJson
    try { pluginJson = await loadManifest(entry.path) } catch { continue }
    if ((pluginJson.runes ?? {})[runeKey]) {
      matches.push({ pluginKey, runeKey, pluginDir: entry.path, pluginCacheDir: entry.cacheDir ?? entry.path, pluginJson })
    }
  }

  if (matches.length > 1) {
    const names = matches.map(m => m.pluginKey).join(', ')
    const options = matches.map(m => `${m.pluginKey}:${runeKey}`).join(' or ')
    throw new Error(`"${runeKey}" matches runes in multiple plugins: ${names}. Use ${options} to specify one.`)
  }
  return matches[0] ?? null
}

/**
 * The config entry that `crunes permissions allow` has to name for `key`: a plugin rune is configured under
 * its full name only. Follows the order runRune resolves a key in.
 */
export async function grantKey(config, key) {
  const localOnly = key.startsWith('project:')
  if (localOnly) return key.slice('project:'.length)
  const entry = getRune(config, key)
  if (entry?.plugin && scopedPermissions(entry)) return key // an alias with permissions of its own uses only those
  const match = await resolvePluginRune(config, entry?.plugin ?? key)
    ?? (entry ? null : await resolveRuneFromPlugins(config, key).catch(() => null))
  return match ? `${match.pluginKey}:${match.runeKey}` : key
}

/**
 * Run a resolved plugin rune: an isolate module in the sandbox, or a native script or program
 * once it has been trusted in its current form — announced on standard error every time.
 */
async function runPluginMatch({ match, pluginJson, projectPerms, projectVars, key, args, dir, config, opts, callChain, instanceId }) {
  const { pluginKey, runeKey, pluginDir, pluginCacheDir } = match
  const rune = pluginJson.runes?.[runeKey]
  if (rune && isNativeRune(rune)) {
    const entry = (await loadRegistry()).plugins[pluginKey]
    assertTrusted({ kind: 'plugin', key: pluginKey, entry, manifest: pluginJson, what: `The rune "${pluginKey}:${runeKey}"` })
    process.stderr.write(`[crunes] ${pluginKey}:${runeKey} is a plugin script: it runs natively, outside the sandbox, with your full access.\n`)
    const block = { run: rune.run, args: rune.args, vars: overlay(rune.vars, projectVars, `runes["${key}"].vars`) }
    const result = await runRunBlock({
      dir, key, args, entry: block, opts, configDir: pluginDir, callChain, instanceId,
      extraEnv: { CRUNES_PLUGIN_ROOT: pluginDir },
    })
    return result?.directExitCode !== undefined ? result : normaliseResult(result)
  }
  const { executePluginRune } = await import('./isolation/runner.js')
  const timeout = blockOf(rune, 'run')?.timeout
  const result = await executePluginRune({
    pluginDir, pluginCacheDir, runeKey, pluginJson, projectPerms, projectVars, args,
    projectDir: dir, opts: { libraries: neededLibraries(pluginKey, pluginJson), ...(timeout != null && { isolateTimeoutMs: timeout * 1000 }) }, callChain,
    sections: opts.sections ?? null,
    lifecycle: 'run',
    onEvent: opts.onEvent ?? null,
    instanceId,
    runtime: opts.runtime ?? null,
    nested: opts.nested ?? null,
  })
  return normaliseResult(result)
}

/**
 * Whether a key names a sandboxed rune, which can run inside this process, and not a script or
 * program, which needs standard streams of its own. An unknown key counts: running it reports it.
 */
export async function runsInSandbox(config, key, configDir) {
  const ofPlugin = match => loadManifest(match.pluginDir).then(({ runes }) => !runes?.[match.runeKey] || !isNativeRune(runes[match.runeKey]))
  const localOnly = key.startsWith('project:')
  if (localOnly) key = key.slice(8)
  const match = localOnly ? null : await resolvePluginRune(config, key)
  if (match) return ofPlugin(match)
  const entry = getRune(config, key)
  if (entry?.plugin) {
    const alias = await resolvePluginRune(config, entry.plugin)
    return alias ? ofPlugin(alias) : true
  }
  if (entry) return describeRunBlock(entry, configDir).runtime === 'isolate'
  const found = localOnly ? null : await resolveRuneFromPlugins(config, key)
  return found ? ofPlugin(found) : true
}

export async function runRune(dir, config, key, args, opts = {}) {
  const configDir = opts.configDir ?? dir
  const instanceId = opts.instanceId ?? "1"

  let localOnly = false
  if (key.startsWith('project:')) {
    key = key.slice(8)
    localOnly = true
  }

  const callChain = enterCall(key, opts.nested?.callChain)

  const pluginMatch = localOnly ? null : await resolvePluginRune(config, key)
  if (pluginMatch) {
    const { pluginKey, runeKey, pluginDir } = pluginMatch
    const pluginJson   = await loadManifest(pluginDir)
    const projectPerms = scopedPermissions(config.runes?.[`${pluginKey}:${runeKey}`])
    const projectVars  = config.runes?.[`${pluginKey}:${runeKey}`]?.vars ?? {}
    return runPluginMatch({ match: pluginMatch, pluginJson, projectPerms, projectVars, key, args, dir, config, opts, callChain, instanceId })
  }

  const entry = getRune(config, key)

  if (!entry && !localOnly) {
    const autoMatch = await resolveRuneFromPlugins(config, key)
    if (autoMatch) {
      const { pluginKey, runeKey, pluginJson } = autoMatch
      const projectPerms = scopedPermissions(config.runes?.[`${pluginKey}:${runeKey}`])
      const projectVars  = config.runes?.[`${pluginKey}:${runeKey}`]?.vars ?? {}
      return runPluginMatch({ match: autoMatch, pluginJson, projectPerms, projectVars, key, args, dir, config, opts, callChain, instanceId })
    }
    return null
  }

  if (!entry) return null

  if (entry.plugin) {
    const aliasMatch = await resolvePluginRune(config, entry.plugin)
    if (!aliasMatch) throw new Error(`Plugin alias "${key}" → "${entry.plugin}" is not enabled or installed.`)
    const { pluginKey, runeKey, pluginDir } = aliasMatch
    const pluginJson   = await loadManifest(pluginDir)
    const projectPerms = scopedPermissions(entry) ?? scopedPermissions(config.runes?.[`${pluginKey}:${runeKey}`])
    const projectVars  = entry.vars ?? config.runes?.[`${pluginKey}:${runeKey}`]?.vars ?? {}
    return runPluginMatch({ match: aliasMatch, pluginJson, projectPerms, projectVars, key, args, dir, config, opts, callChain, instanceId })
  }

  const result = await runRunBlock({ dir, key, args, entry, opts, configDir, callChain, instanceId })
  return result?.directExitCode !== undefined ? result : normaliseResult(result)
}

// A string result becomes a markdown section so rendering, JSONL and section
// filters only ever see sections. Strings are named output, output-2, … so a filter
// can tell them apart.
function normaliseResult(result) {
  if (result == null) return []
  const items = (Array.isArray(result) ? result : [result]).filter(item => item != null && item !== false)
  let strings = 0
  return items.map(item => {
    if (typeof item !== 'string') return checkedSection(item)
    strings++
    const name = strings === 1 ? 'output' : `output-${strings}`
    return { name, attrs: {}, data: { type: 'markdown', content: item } }
  })
}

/**
 * Resolve a rune key to an entry object with a createReplSession() method and the REPL's
 * per-input `timeout` in seconds, if one is set.
 * Throws if the key cannot be resolved.
 */
export async function resolveRuneEntry(projectDir, config, key, configDir = projectDir) {
  // Plugin-prefixed key (e.g. "myplugin:myrune")
  const pluginMatch = await resolvePluginRune(config, key)
  if (pluginMatch) {
    const { pluginKey, runeKey, pluginDir, pluginCacheDir } = pluginMatch
    const pluginJson = await loadManifest(pluginDir)
    const projectPerms = scopedPermissions(config.runes?.[`${pluginKey}:${runeKey}`])
    const at = `runes["${pluginKey}:${runeKey}"]`
    const vars = expandVars(overlay(pluginJson.runes[runeKey]?.vars, config.runes?.[`${pluginKey}:${runeKey}`]?.vars, `${at}.vars`), { where: at })
    const effective = computeEffectivePermissions(
      scopedPermissions(pluginJson.runes[runeKey]) ?? {},
      projectPerms ?? {},
      'repl',
      vars
    )
    await warnPermissionMistakes(effective, `${at}.repl.permissions`)
    return {
      timeout: blockOf(config.runes?.[`${pluginKey}:${runeKey}`], 'repl')?.timeout ?? blockOf(pluginJson.runes[runeKey], 'repl')?.timeout,
      async createReplSession(args, opts = {}) {
        const { getPluginRunePath, runRuneInRepl } = await import('./isolation/runner.js')
        const runeFile = getPluginRunePath(pluginDir, runeKey, pluginJson, 'repl')
        const nodeModulesDir = join(pluginCacheDir, 'node_modules')
        return runRuneInRepl(runeFile, effective, args, projectDir, {
          nodeModulesDir,
          pluginDeps: pluginJson.dependencies ?? {},
          pluginDir,
          pluginId: `${pluginJson.name}@${pluginJson.version}`,
          vars,
          runeKey,
          onEvent: opts.onEvent ?? null,
          instanceId: opts.instanceId ?? '1',
          runtime: opts.runtime ?? null,
          libraries: neededLibraries(pluginKey, pluginJson),
        })
      }
    }
  }

  // Local config rune: a REPL exists only when the entry declares a repl block.
  const entry = getRune(config, key)
  if (entry && !entry.plugin && entry.repl == null) {
    throw new Error(`Rune "${key}" has no repl block — a rune has a REPL only when its entry declares one.`)
  }
  if (entry && !entry.plugin) {
    const runeFile = blockModule(entry, 'repl', configDir)
    const vars = expandVars(entry.vars, { where: `runes["${key}"]` })
    const effective = computeEffectivePermissions(scopedPermissions(entry) ?? {}, undefined, 'repl', vars)
    await warnPermissionMistakes(effective, `runes["${key}"].repl.permissions`)
    return {
      timeout: blockOf(entry, 'repl').timeout,
      async createReplSession(args, opts = {}) {
        const { runRuneInRepl } = await import('./isolation/runner.js')
        return runRuneInRepl(runeFile, effective, args, projectDir, {
          vars,
          runeKey: key,
          onEvent: opts.onEvent ?? null,
          instanceId: opts.instanceId ?? '1',
          runtime: opts.runtime ?? null,
          configDir,
          nodeModulesDir: join(getLocalBase(configDir), 'node_modules'),
          pluginDeps: null,
        })
      }
    }
  }

  // Auto-discover from enabled plugins (bare key, no prefix)
  const autoMatch = await resolveRuneFromPlugins(config, key)
  if (autoMatch) {
    const { pluginKey, runeKey, pluginDir, pluginCacheDir, pluginJson } = autoMatch
    const projectPerms = scopedPermissions(config.runes?.[`${pluginKey}:${runeKey}`])
    const at = `runes["${pluginKey}:${runeKey}"]`
    const vars = expandVars(overlay(pluginJson.runes[runeKey]?.vars, config.runes?.[`${pluginKey}:${runeKey}`]?.vars, `${at}.vars`), { where: at })
    const effective = computeEffectivePermissions(
      scopedPermissions(pluginJson.runes[runeKey]) ?? {},
      projectPerms ?? {},
      'repl',
      vars
    )
    await warnPermissionMistakes(effective, `${at}.repl.permissions`)
    return {
      timeout: blockOf(config.runes?.[`${pluginKey}:${runeKey}`], 'repl')?.timeout ?? blockOf(pluginJson.runes[runeKey], 'repl')?.timeout,
      async createReplSession(args, opts = {}) {
        const { getPluginRunePath, runRuneInRepl } = await import('./isolation/runner.js')
        const runeFile = getPluginRunePath(pluginDir, runeKey, pluginJson, 'repl')
        const nodeModulesDir = join(pluginCacheDir, 'node_modules')
        return runRuneInRepl(runeFile, effective, args, projectDir, {
          nodeModulesDir,
          pluginDeps: pluginJson.dependencies ?? {},
          pluginDir,
          pluginId: `${pluginJson.name}@${pluginJson.version}`,
          vars,
          runeKey,
          onEvent: opts.onEvent ?? null,
          instanceId: opts.instanceId ?? '1',
          runtime: opts.runtime ?? null,
          libraries: neededLibraries(pluginKey, pluginJson),
        })
      }
    }
  }

  throw new Error(`Unknown key: "${key}". Looked in: ${describeConfigLayers(configDir)}.`)
}

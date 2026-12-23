import { join } from 'node:path'
import { loadRegistry, resolvePluginKeyScoped } from '../plugin/registry.js'
import { isNativeRune, trustDigest, trustState, untrustedError } from '../plugin/native.js'
import { loadPluginJson } from '../plugin/manifest.js'
import { computeEffectivePermissions } from './permissions/permissions.js'
import { CircularRuneError } from '../core/errors.js'
import { enabledPluginKeys, getRune, normaliseRune } from '../core/config.js'
import { getLocalBase, getStorePath } from '../store/index.js'
import { runRunBlock } from './native/run-block.js'
import { scopedPermissions, blockModule } from '../core/rune-entry.js'

export { getRune, normaliseRune }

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

  const enabledPlugins = enabledPluginKeys(config)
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
  const enabledPlugins = enabledPluginKeys(config)
  if (enabledPlugins.length === 0) return null

  let registry
  try { registry = await loadRegistry() } catch { return null }

  const matches = []
  for (const pluginKey of enabledPlugins) {
    const entry = registry.plugins?.[pluginKey]
    if (!entry) continue
    let pluginJson
    try { pluginJson = await loadPluginJson(entry.path) } catch { continue }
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
 * Where a grant for `key` belongs: the entry to write it to and, when a list there would take the place of the one
 * the plugin ships, the manifest holding that. Follows the order runRune resolves a key in.
 */
export async function grantTarget(config, key, lifecycle = 'run') {
  const localOnly = key.startsWith('project:')
  const name = localOnly ? key.slice('project:'.length) : key
  const entry = getRune(config, name)
  let match = localOnly ? null : await resolvePluginRune(config, name)
  if (!match && entry?.plugin) {
    if (scopedPermissions(entry)) return { key: name } // an alias with grants of its own uses only those
    match = await resolvePluginRune(config, entry.plugin)
  }
  if (!match && !entry && !localOnly) match = await resolveRuneFromPlugins(config, name)
  if (!match) return { key: name }

  const target = `${match.pluginKey}:${match.runeKey}`
  if (scopedPermissions(config.runes?.[target])?.[lifecycle]?.allow) return { key: target }
  return { key: target, replaces: join(match.pluginDir, '.crunes-plugin', 'plugin.json') }
}

/**
 * Run a resolved plugin rune: an isolate module in the sandbox, or a native script or program
 * once it has been trusted in its current form — announced on standard error every time.
 */
async function runPluginMatch({ match, pluginJson, projectPerms, projectVars, key, args, dir, config, opts, runeCallback, instanceId }) {
  const { pluginKey, runeKey, pluginDir, pluginCacheDir } = match
  const rune = pluginJson.runes?.[runeKey]
  if (rune && isNativeRune(rune)) {
    const registry = await loadRegistry()
    const state = trustState(registry.plugins?.[pluginKey], runeKey, trustDigest(pluginDir, rune))
    if (state !== 'trusted') throw untrustedError(pluginKey, runeKey, state)
    process.stderr.write(`[crunes] ${pluginKey}:${runeKey} is a plugin script: it runs natively, outside the sandbox, with your full access.\n`)
    const entry = { run: rune.run, args: rune.args, vars: { ...(rune.vars ?? {}), ...projectVars } }
    const result = await runRunBlock({
      dir, key, args, entry, opts, configDir: pluginDir, runeCallback, instanceId,
      extraEnv: { CRUNES_PLUGIN_ROOT: pluginDir },
    })
    return result?.directExitCode !== undefined ? result : normaliseResult(result)
  }
  const { executePluginRune } = await import('./isolation/runner.js')
  const result = await executePluginRune({
    pluginDir, pluginCacheDir, runeKey, pluginJson, projectPerms, projectVars, args,
    projectDir: dir, opts: config, runeCallback,
    sections: opts.sections ?? null,
    lifecycle: 'run',
    onEvent: opts.onEvent ?? null,
    instanceId,
  })
  return normaliseResult(result)
}

export async function runRune(dir, config, key, args, opts = {}, _callStack = []) {
  const configDir = opts.configDir ?? dir
  const instanceId = opts.instanceId ?? "1"

  let localOnly = false
  if (key.startsWith('project:')) {
    key = key.slice(8)
    localOnly = true
  }

  if (_callStack.includes(key)) {
    throw new CircularRuneError([..._callStack, key])
  }

  const nextStack = [..._callStack, key]
  let childCounter = 0
  const runeCallback = (childKey, childArgs) => {
    childCounter++
    const childInstanceId = `${instanceId}.${childCounter}`
    return runRune(dir, config, childKey, childArgs, {
      configDir,
      onEvent: opts.onEvent,
      instanceId: childInstanceId
    }, nextStack)
  }

  const pluginMatch = localOnly ? null : await resolvePluginRune(config, key)
  if (pluginMatch) {
    const { pluginKey, runeKey, pluginDir } = pluginMatch
    const pluginJson   = await loadPluginJson(pluginDir)
    const projectPerms = scopedPermissions(config.runes?.[`${pluginKey}:${runeKey}`])
    const projectVars  = config.runes?.[`${pluginKey}:${runeKey}`]?.vars ?? {}
    return runPluginMatch({ match: pluginMatch, pluginJson, projectPerms, projectVars, key, args, dir, config, opts, runeCallback, instanceId })
  }

  const entry = getRune(config, key)

  if (!entry && !localOnly) {
    const autoMatch = await resolveRuneFromPlugins(config, key)
    if (autoMatch) {
      const { pluginKey, runeKey, pluginJson } = autoMatch
      const projectPerms = scopedPermissions(config.runes?.[`${pluginKey}:${runeKey}`])
      const projectVars  = config.runes?.[`${pluginKey}:${runeKey}`]?.vars ?? {}
      return runPluginMatch({ match: autoMatch, pluginJson, projectPerms, projectVars, key, args, dir, config, opts, runeCallback, instanceId })
    }
    return null
  }

  if (!entry) return null

  if (entry.plugin) {
    const aliasMatch = await resolvePluginRune(config, entry.plugin)
    if (!aliasMatch) throw new Error(`Plugin alias "${key}" → "${entry.plugin}" is not enabled or installed.`)
    const { pluginKey, runeKey, pluginDir } = aliasMatch
    const pluginJson   = await loadPluginJson(pluginDir)
    const projectPerms = scopedPermissions(entry) ?? scopedPermissions(config.runes?.[`${pluginKey}:${runeKey}`])
    const projectVars  = entry.vars ?? config.runes?.[`${pluginKey}:${runeKey}`]?.vars ?? {}
    return runPluginMatch({ match: aliasMatch, pluginJson, projectPerms, projectVars, key, args, dir, config, opts, runeCallback, instanceId })
  }

  const result = await runRunBlock({ dir, key, args, entry, opts, configDir, runeCallback, instanceId })
  return result?.directExitCode !== undefined ? result : normaliseResult(result)
}

// A string result becomes a markdown section so rendering, JSONL and section
// filters only ever see sections. Strings are named output, output-2, … because
// the run command de-duplicates sections by name.
function normaliseResult(result) {
  if (result == null) return []
  const items = Array.isArray(result) ? result : [result]
  let strings = 0
  return items.map(item => {
    if (typeof item !== 'string') return item
    strings++
    const name = strings === 1 ? 'output' : `output-${strings}`
    return { name, attrs: {}, data: { type: 'markdown', content: item } }
  })
}

/**
 * Resolve a rune key to an entry object with a createReplSession() method.
 * Throws if the key cannot be resolved.
 */
export async function resolveRuneEntry(projectDir, config, key, configDir = projectDir) {
  // Plugin-prefixed key (e.g. "myplugin:myrune")
  const pluginMatch = await resolvePluginRune(config, key)
  if (pluginMatch) {
    const { pluginKey, runeKey, pluginDir, pluginCacheDir } = pluginMatch
    const pluginJson = await loadPluginJson(pluginDir)
    const projectPerms = scopedPermissions(config.runes?.[`${pluginKey}:${runeKey}`])
    const effective = computeEffectivePermissions(
      scopedPermissions(pluginJson.runes[runeKey]) ?? {},
      projectPerms ?? {},
      'repl'
    )
    const vars = { ...(pluginJson.runes[runeKey]?.vars ?? {}), ...(config.runes?.[`${pluginKey}:${runeKey}`]?.vars ?? {}) }
    return {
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
    const effective = computeEffectivePermissions(scopedPermissions(entry) ?? {}, undefined, 'repl')
    const vars = entry.vars ?? {}
    return {
      async createReplSession(args, opts = {}) {
        const { runRuneInRepl } = await import('./isolation/runner.js')
        return runRuneInRepl(runeFile, effective, args, projectDir, {
          vars,
          runeKey: key,
          onEvent: opts.onEvent ?? null,
          instanceId: opts.instanceId ?? '1',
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
    const effective = computeEffectivePermissions(
      scopedPermissions(pluginJson.runes[runeKey]) ?? {},
      projectPerms ?? {},
      'repl'
    )
    const vars = { ...(pluginJson.runes[runeKey]?.vars ?? {}), ...(config.runes?.[`${pluginKey}:${runeKey}`]?.vars ?? {}) }
    return {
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
        })
      }
    }
  }

  throw new Error(`Unknown key: "${key}". Looked in: ${describeConfigLayers(configDir)}.`)
}

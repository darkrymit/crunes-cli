import { spawnSync } from 'node:child_process'
import { loadConfig, coercePlugins } from '../../core/config.js'
import { getConfigPath, readRawConfig } from '../../core/config-writer.js'
import { output } from '../../shared/output.js'
import { describeRunBlock } from '../../rune/native/run-block.js'
import { existsSync } from 'node:fs'
import { loadJsonSchema } from '../../rune/native/schema.js'
import { relative } from 'node:path'
import { resolveInterpreter, assertNotMissedRename, onPath } from '../../rune/native/runtime.js'
import { loadRegistry } from '../../plugin/registry.js'
import { loadPluginJson } from '../../plugin/manifest.js'
import { isNativeRune, trustDigest, trustState } from '../../plugin/native.js'

/**
 * Audit installed plugins for native runes and their trust status.
 */
export async function checkPluginNativeTrust(config) {
  const results = []
  let registry
  try { registry = await loadRegistry() } catch { return results }
  const enabled = new Set(Object.entries(config?.plugins ?? {}).filter(([, v]) => v).map(([k]) => k))

  for (const [pluginKey, regEntry] of Object.entries(registry.plugins ?? {})) {
    if (!enabled.has(pluginKey) || !regEntry?.path) continue
    try {
      const pj = await loadPluginJson(regEntry.path)
      for (const [runeKey, runeDef] of Object.entries(pj.runes ?? {})) {
        if (!isNativeRune(runeDef)) continue
        const digest = trustDigest(regEntry.path, runeDef)
        const state = trustState(regEntry, runeKey, digest)
        if (state === 'trusted') {
          results.push({ ok: true, message: `plugin ${pluginKey}:${runeKey} native script trusted` })
        } else if (state === 'changed') {
          results.push({ ok: false, message: `plugin ${pluginKey}:${runeKey} changed since trusted (run: crunes plugin trust ${pluginKey} ${runeKey})` })
        } else {
          results.push({ ok: false, message: `plugin ${pluginKey}:${runeKey} runs natively outside sandbox and is not yet trusted (run: crunes plugin trust ${pluginKey} ${runeKey})` })
        }
      }
    } catch {
      // ignore unreadable plugin manifests
    }
  }
  return results
}

/**
 * One line per rune declared with a run block: what runs it, or why it cannot run.
 * Returns { ok, message } so the caller decides how to print and whether it fails doctor.
 */
export function checkRunBlockRunes(config, projectRoot) {
  const results = []
  for (const [key, entry] of Object.entries(config?.runes ?? {})) {
    if (entry?.run == null) continue
    const run = typeof entry.run === 'string' ? { command: entry.run } : entry.run
    if (!run?.command) continue
    const desc = describeRunBlock(entry, projectRoot)
    if (desc.runtime === 'isolate') {
      results.push({ ok: true, message: `${key} → isolate` })
      continue
    }
    try {
      if (desc.runtime === 'program') {
        if (!onPath(desc.command)) throw new Error(`"${desc.command}" is not on PATH`)
      } else if (!existsSync(desc.command)) {
        throw new Error(`${relative(projectRoot, desc.command).replace(/\\/g, '/')} does not exist`)
      }
      assertNotMissedRename(desc.command, desc.runtime, projectRoot)
      if (desc.argsModule && /\.json$/i.test(desc.argsModule)) {
        loadJsonSchema(desc.argsModule, relative(projectRoot, desc.argsModule).replace(/\\/g, '/'))
      }
      const found = resolveInterpreter(desc.runtime, projectRoot)
      const how = found ? `${desc.runtime}: ${[found.command, ...found.args].join(' ')}` : desc.runtime === 'program' ? `program: ${onPath(desc.command)}` : `${desc.runtime}: run directly`
      results.push({ ok: true, message: `${key} → ${how} (native)` })
    } catch (err) {
      results.push({ ok: false, message: `${key}: ${err.message}` })
    }
  }
  return results
}

const KNOWN_FORMATS = new Set(['1'])

/**
 * Overlaps between the raw global and project layers. Both kinds of overlap are
 * legitimate, so these are warnings — the point is that merging hides them.
 */
export function collectLayerWarnings({ global = {}, project = {} } = {}) {
  const warnings = []

  for (const key of Object.keys(project.runes ?? {})) {
    if (global.runes?.[key]) {
      warnings.push(`rune "${key}" shadows the global rune of the same name`)
    }
  }

  const globalPlugins = coercePlugins(global.plugins)
  const projectPlugins = coercePlugins(project.plugins)
  for (const [key, enabled] of Object.entries(projectPlugins)) {
    if (globalPlugins[key] === true && enabled === false) {
      warnings.push(`plugin "${key}" is enabled globally but disabled in this project`)
    }
  }

  return warnings
}

export async function handler({ format = 'text', projectRoot = process.cwd() } = {}) {
  let anyFailed = false
  const checks = []
  const warnings = []
  const jsonMode = format === 'json'
  const record = (ok, level, message) => {
    checks.push({ ok, level, message })
    if (!jsonMode) output[level](message)
  }

  const major = parseInt(process.versions.node.split('.')[0], 10)
  if (major >= 22) {
    record(true, 'success', `Node.js v${process.versions.node}`)
  } else {
    record(false, 'error', `Node.js v${process.versions.node} — requires >= 22`)
    anyFailed = true
  }

  const versionResult = spawnSync('crunes', ['--version'], { encoding: 'utf8', shell: true, windowsHide: true })
  if (versionResult.status === 0) {
    record(true, 'success', `crunes ${versionResult.stdout.trim()} in PATH`)
  } else {
    record(true, 'warn', 'crunes not found globally in PATH (you can still run it locally or via npx)')
  }

  let config
  try {
    config = loadConfig(projectRoot)
  } catch (err) {
    record(false, 'error', `Config: ${err.message}`)
    anyFailed = true
  }

  if (config) {
    const runeCount = Object.keys(config.runes ?? {}).length
    if (config.format !== undefined && !KNOWN_FORMATS.has(String(config.format))) {
      record(false, 'error', `Config format "${config.format}" not recognised by this CLI version`)
      anyFailed = true
    } else {
      record(true, 'success', `Config valid — ${runeCount} rune${runeCount === 1 ? '' : 's'} registered`)
    }
    for (const { ok, message } of checkRunBlockRunes(config, projectRoot)) {
      if (ok) record(true, 'success', message)
      else { record(false, 'error', message); anyFailed = true }
    }
    for (const { ok, message } of await checkPluginNativeTrust(config)) {
      if (ok) record(true, 'success', message)
      else record(true, 'info', message)
    }
  }

  // Read the raw layers, not the merged config — merging is what erases overlap.
  const globalPath = getConfigPath({ global: true })
  let globalRaw = null
  try { globalRaw = readRawConfig(globalPath) } catch { /* reported by loadConfig above */ }

  if (process.env.CRUNES_NO_GLOBAL === '1') {
    record(true, 'warn', 'Global config skipped (CRUNES_NO_GLOBAL=1)')
  } else if (globalRaw) {
    record(true, 'success', `Global config found at ${globalPath}`)
  } else {
    record(true, 'info', `No global config at ${globalPath}`)
  }

  let projectRaw = null
  try { projectRaw = readRawConfig(getConfigPath({ configRoot: projectRoot })) } catch { /* ditto */ }
  if (!projectRaw) {
    record(true, 'info', 'No project config — crunes runs rootless here, writing no local state')
  }

  for (const warning of collectLayerWarnings({ global: globalRaw ?? {}, project: projectRaw ?? {} })) {
    warnings.push(warning)
    if (!jsonMode) output.warn(warning)
  }

  if (jsonMode) {
    process.stdout.write(JSON.stringify({ ok: !anyFailed, checks, warnings }, null, 2) + '\n')
  }

  if (anyFailed) {
    process.exit(1)
  }
}

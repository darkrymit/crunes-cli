import { spawnSync } from 'node:child_process'
import { loadConfig, coercePlugins, enabledPluginKeys } from '../../core/config.js'
import { getConfigPath, readRawConfig } from '../../core/config-writer.js'
import { output } from '../../shared/output.js'
import { describeRunBlock, toolsOf } from '../../rune/native/run-block.js'
import { assertSyntax } from '../../rune/isolation/syntax.js'
import { existsSync } from 'node:fs'
import { loadJsonSchema } from '../../rune/native/schema.js'
import { relative, resolve } from 'node:path'
import { resolveInterpreter, assertNotMissedRename } from '../../rune/native/runtime.js'
import { findProgram } from '../../rune/native/program.js'
import { loadRegistry } from '../../plugin/registry.js'
import { loadPluginJson } from '../../plugin/manifest.js'
import { isNativeRune, trustDigest, trustState } from '../../plugin/native.js'
import { extensionTrustState } from '../../plugin/extension.js'
import { resolvePluginRune } from '../../rune/resolver.js'
import { blockOf, commandRuns, runBlocks } from '../../core/rune-entry.js'
import { overlay, settle, unmatchedRemovals } from '../../core/extend.js'
import { expandRules, expandVars } from '../../core/placeholders.js'

/**
 * Audit installed plugins for native runes and extensions, and their trust status.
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
      if (pj.extension) {
        const state = extensionTrustState(regEntry, pj.extension)
        const why = { trusted: 'trusted', changed: 'changed since trusted', untrusted: 'runs outside sandbox and is not yet trusted' }[state]
        results.push({
          ok: state === 'trusted',
          message: `plugin ${pluginKey} extension "${pj.extension.name}" ${why}${state === 'trusted' ? '' : ` (run: crunes plugin trust ${pluginKey})`}`,
        })
      }
    } catch {
      // ignore unreadable plugin manifests
    }
  }
  return results
}

function assertExists(file, projectRoot) {
  if (!existsSync(file)) throw new Error(`${relative(projectRoot, file).replace(/\\/g, '/')} does not exist`)
}

function assertReadable({ command, runtime }, projectRoot) {
  if (runtime !== 'isolate') return
  assertExists(command, projectRoot)
  assertSyntax(command)
}

/**
 * One line per rune declared with a run block: what runs it, or why it cannot run.
 * Returns { ok, message } so the caller decides how to print and whether it fails doctor.
 */
export function checkRunBlockRunes(config, projectRoot) {
  const results = []
  for (const [key, entry] of Object.entries(config?.runes ?? {})) {
    // Every program the rune may start, each checked as a rune of its own.
    const own = commandRuns(entry?.args).map(c => ({ name: `${key} ${c.path.join(' ')}`, run: c.run }))
    const all = [...(entry?.run == null ? [] : [{ name: key, run: entry.run, main: true }]), ...own]
    for (const { name, run, main } of all) {
      for (const block of runBlocks(run)) {
        if (block.command) results.push(checkRunBlock(name, { ...entry, run: block, ...(!main && { args: null, repl: null }) }, projectRoot))
      }
    }
  }
  return results
}

/** What runs one script or program, or why it cannot run, as `{ ok, message }`. */
function checkRunBlock(name, entry, projectRoot) {
  const desc = describeRunBlock(entry, projectRoot)
  try {
    if (entry.repl != null) assertReadable(describeRunBlock({ run: entry.repl }, projectRoot), projectRoot)
    if (desc.runtime === 'isolate') {
      assertReadable(desc, projectRoot)
      return { ok: true, message: `${name} → isolate` }
    }
    let program = null
    if (desc.runtime === 'program') {
      const { cwd } = entry.run
      // A folder with a placeholder is known only when the rune runs.
      const folders = cwd && !cwd.includes('${') ? [resolve(projectRoot, cwd), projectRoot] : [projectRoot]
      const projectDirs = toolsOf(entry, ...folders)
      program = desc.command === 'crunes' ? 'this crunes' : findProgram(desc.command, { projectDirs })
      if (!program) throw new Error(`"${desc.command}" is not on PATH${projectDirs.length ? ' or among the tools installed in this project' : ''}`)
    } else {
      assertExists(desc.command, projectRoot)
    }
    assertNotMissedRename(desc.command, desc.runtime, projectRoot)
    if (desc.argsModule && /\.json$/i.test(desc.argsModule)) {
      loadJsonSchema(desc.argsModule, relative(projectRoot, desc.argsModule).replace(/\\/g, '/'))
    }
    const found = resolveInterpreter(desc.runtime, projectRoot)
    const how = found ? `${desc.runtime}: ${[found.command, ...found.args].join(' ')}` : desc.runtime === 'program' ? `program: ${program}` : `${desc.runtime}: run directly`
    return { ok: true, message: `${name} → ${how} (native)` }
  } catch (err) {
    return { ok: false, message: `${name}: ${err.message}` }
  }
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

const EXTENDABLE = [
  { at: 'vars', read: entry => entry?.vars },
  { at: 'run.permissions', read: entry => blockOf(entry, 'run')?.permissions },
  { at: 'repl.permissions', read: entry => blockOf(entry, 'repl')?.permissions },
]

/**
 * Where a layer drops inherited settings without saying so, or asks to remove what is not there.
 * layers: [{ name, raw }], lowest first. pluginRunes: the manifest entry behind each rune key that
 * refers to a plugin rune.
 */
export function collectExtendWarnings(layers, pluginRunes) {
  const warnings = []
  for (const key of new Set(layers.flatMap(({ raw }) => Object.keys(raw.runes ?? {})))) {
    for (const { at, read } of EXTENDABLE) {
      const shipped = settle(read(pluginRunes[key]))
      let current = shipped
      for (const { name, raw } of layers) {
        const over = read(raw.runes?.[key])
        if (!over) continue
        const where = `${name}: runes["${key}"].${at}`
        for (const [field, removals] of Object.entries(over)) {
          if (!field.endsWith('-')) continue
          for (const entry of unmatchedRemovals(current[field.slice(0, -1)], removals)) {
            warnings.push(`${where}["${field}"] — ${JSON.stringify(entry)} matches nothing, so it removes nothing`)
          }
        }
        const hidden = at !== 'vars' && over.allow ? (shipped.allow ?? []).filter(grant => !over.allow.includes(grant)) : []
        if (hidden.length) {
          warnings.push(`${where}.allow drops ${hidden.length} of the plugin's ${shipped.allow.length} grants — write "allow+" to add to them instead`)
        }
        current = overlay(current, over, where)
      }
    }
  }
  return warnings
}

/** Allow rules that grant nothing because an env value is missing, and settings that cannot be filled. */
export function collectSkippedRules(config, pluginRunes) {
  const found = []
  const runes = config.runes ?? {}
  for (const key of new Set([...Object.keys(runes), ...Object.keys(pluginRunes)])) {
    const where = `runes["${key}"]`
    const shipped = pluginRunes[key]
    const entry = runes[key]
    try {
      const vars = expandVars(overlay(shipped?.vars, entry?.vars ?? runes[entry?.plugin]?.vars), { where })
      for (const mode of ['run', 'repl']) {
        const granted = blockOf(entry, mode)?.permissions ?? blockOf(runes[entry?.plugin], mode)?.permissions
        const { allow, deny } = overlay(blockOf(shipped, mode)?.permissions, granted)
        const at = `${where}.${mode}.permissions`
        for (const { rule, name } of expandRules(allow, { vars, where: at, kind: 'allow' }).skipped) {
          found.push(`${at}.allow: "${rule}" grants nothing — ${name} is not set`)
        }
        expandRules(deny, { vars, where: at, kind: 'deny' })
      }
    } catch (err) {
      found.push(err.message)
    }
  }
  return found
}

/** The manifest entry behind every rune key that refers to a plugin rune, configured or only enabled. */
async function pluginRunesOf(config) {
  const found = {}
  for (const [key, entry] of Object.entries(config.runes ?? {})) {
    const match = await resolvePluginRune(config, entry?.plugin ?? key)
    if (!match) continue
    try {
      found[key] = (await loadPluginJson(match.pluginDir)).runes[match.runeKey]
    } catch { /* an unreadable manifest is reported when the rune runs */ }
  }
  const aliased = new Set(Object.values(config.runes ?? {}).map(entry => entry?.plugin))
  let registry
  try { registry = await loadRegistry() } catch { return found }
  for (const pluginKey of enabledPluginKeys(config)) {
    let runes = {}
    try { runes = (await loadPluginJson(registry.plugins[pluginKey].path)).runes } catch { continue }
    for (const [runeKey, rune] of Object.entries(runes)) {
      const key = `${pluginKey}:${runeKey}`
      if (!aliased.has(key)) found[key] ??= rune
    }
  }
  return found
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
  if (major >= 24) {
    record(true, 'success', `Node.js v${process.versions.node}`)
  } else {
    record(false, 'error', `Node.js v${process.versions.node} — requires >= 24`)
    anyFailed = true
  }

  const versionResult = spawnSync('crunes --version', { encoding: 'utf8', shell: true, windowsHide: true })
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

  const extendWarnings = []
  if (config) {
    const pluginRunes = await pluginRunesOf(config)
    for (const message of collectSkippedRules(config, pluginRunes)) record(true, 'info', message)
    const localRaw = projectRaw && readRawConfig(getConfigPath({ configRoot: projectRoot, local: true }))
    extendWarnings.push(...collectExtendWarnings([
      { name: 'global config.json', raw: process.env.CRUNES_NO_GLOBAL === '1' ? null : globalRaw },
      { name: 'config.json', raw: projectRaw },
      { name: 'config.local.json', raw: localRaw },
    ].filter(layer => layer.raw), pluginRunes))
  }

  for (const warning of [...collectLayerWarnings({ global: globalRaw ?? {}, project: projectRaw ?? {} }), ...extendWarnings]) {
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

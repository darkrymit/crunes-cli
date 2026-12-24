import { join, relative } from 'node:path'
import { loadConfig } from '../../core/config.js'
import { getRune, resolvePluginRune, resolveRuneFromPlugins } from '../../rune/resolver.js'
import { scopedPermissions, blockModule, commandRuns, runBlocks } from '../../core/rune-entry.js'
import { overlay } from '../../core/extend.js'
import { getLocalBase } from '../../store/index.js'
import { expandVars } from '../../core/placeholders.js'
import { neededLibraries } from '../../package/kinds.js'
import { isNativeRune } from '../../package/trust.js'
import { getArgsSchema, getReplSchema, getPluginRunePath } from '../../rune/isolation/runner.js'
import { loadManifest } from '../../package/manifest.js'
import { computeEffectivePermissions } from '../../rune/permissions/permissions.js'
import { output } from '../../shared/output.js'
import { enumerateRunes } from '../../rune/enumerate.js'
import { formatRuneIndex, formatCommandPage, formatGlobalIndex, selectNode, flattenCommands } from '../help-render.js'
import { describeRunBlock, getRunBlockSchema, SEVERAL } from '../../rune/native/run-block.js'
import { isPathCommand, resolveInterpreter } from '../../rune/native/runtime.js'

const SUGGESTIONS = {
  run: 'crunes docs run',
  args: 'crunes docs args',
  intro: 'crunes docs intro',
  utils: 'crunes docs utils',
  globals: 'crunes docs globals',
}

/**
 * Resolve a rune key to everything the docs pages need. Returns null when unknown. `only` leaves the
 * schema of the other lifecycle ('run' or 'repl') out.
 */
export async function resolveRuneDocs(config, key, projectRoot, configRoot, { only } = {}) {
  const pluginMatch = await resolvePluginRune(config, key)
  const localEntry = pluginMatch ? null : getRune(config, key)

  let autoMatch = null
  if (!pluginMatch && !localEntry) {
    autoMatch = await resolveRuneFromPlugins(config, key)
  }
  let aliasMatch = null
  if (localEntry?.plugin) {
    aliasMatch = await resolvePluginRune(config, localEntry.plugin)
    if (!aliasMatch) throw new Error(`Plugin alias "${key}" → "${localEntry.plugin}" is not enabled or installed.`)
  }
  const resolved = pluginMatch ?? autoMatch ?? aliasMatch
  if (!localEntry && !resolved) return null

  let runeFile, replFile = null, relativePath, basePerms, projectPerms, vars, isolateOpts = {}, displayName, displayDescription
  let native = null, runs = null

  if (resolved) {
    const { pluginKey, runeKey, pluginDir, pluginCacheDir } = resolved
    const pluginJson = await loadManifest(pluginDir)
    const runeDef = pluginJson.runes[runeKey] ?? {}
    const override = config.runes?.[`${pluginKey}:${runeKey}`]
    if (isNativeRune(runeDef)) {
      native = describeRunBlock({ run: runeDef.run, args: runeDef.args }, pluginDir)
      runs = `${[runeDef.run.command ?? runeDef.run, ...native.argv].join(' ')} · ${native.runtime} · plugin script, native, full access — runs only once trusted (crunes plugin trust)`
    } else {
      runeFile = getPluginRunePath(pluginDir, runeKey, pluginJson)
    }
    if (runeDef.repl != null) replFile = getPluginRunePath(pluginDir, runeKey, pluginJson, 'repl')
    relativePath = undefined
    basePerms = scopedPermissions(runeDef) ?? {}
    // Same precedence as runRune: an alias entry's own grants and vars, else the override's.
    projectPerms = scopedPermissions(localEntry) ?? scopedPermissions(override)
    vars = overlay(runeDef.vars, localEntry?.vars ?? override?.vars, `runes["${key}"].vars`)
    isolateOpts = {
      pluginDir,
      nodeModulesDir: join(pluginCacheDir, 'node_modules'),
      pluginDeps: pluginJson.dependencies ?? {},
      libraries: neededLibraries(pluginKey, pluginJson),
    }
    displayName = localEntry?.name ?? runeDef.name ?? runeKey
    displayDescription = localEntry?.description ?? runeDef.description ?? null
  } else {
    // Packages are found as in a run.
    isolateOpts = { nodeModulesDir: join(getLocalBase(configRoot), 'node_modules'), pluginDeps: null }
    const desc = describeRunBlock(localEntry, configRoot)
    replFile = blockModule(localEntry, 'repl', configRoot)
    const shown = desc.command === null ? null : isPathCommand(desc.command) ? relative(projectRoot, desc.command).replace(/\\/g, '/') : desc.command
    if (desc.runtime === 'isolate') {
      runeFile = desc.command
      relativePath = shown
      basePerms = scopedPermissions(localEntry) ?? {}
    } else {
      native = desc
      const line = b => [isPathCommand(b.command) ? relative(projectRoot, b.command).replace(/\\/g, '/') : b.command, ...(b.argv ?? [])].join(' ')
      const several = Array.isArray(localEntry.run)
        ? localEntry.run.map(line).join(' && ')
        : commandRuns(localEntry.args).map(c => `${c.path.join(' ')}: ${runBlocks(c.run).map(line).join(' && ')}`).join('; ')
      let interpreter = ''
      try {
        const found = resolveInterpreter(desc.runtime, projectRoot)
        if (found) interpreter = ` (${[found.command, ...found.args].join(' ')})`
      } catch (err) {
        interpreter = ` (not found: ${err.message.split('\n')[0]})`
      }
      runs = desc.runtime === SEVERAL ? `${several} · native, full access` : `${[shown, ...desc.argv].join(' ')} · ${desc.runtime}${interpreter} · native, full access`
      basePerms = scopedPermissions(localEntry) ?? {}
    }
    vars = localEntry.vars ?? {}
    displayName = localEntry.name ?? key
    displayDescription = localEntry.description ?? null
  }

  vars = expandVars(vars, { where: `runes["${key}"]` })
  const runEffective = computeEffectivePermissions(basePerms, projectPerms, 'run', vars)
  const replEffective = computeEffectivePermissions(basePerms, projectPerms, 'repl', vars)

  let schema = null
  let schemaError = null
  if (only !== 'repl') try {
    schema = native
      ? await getRunBlockSchema(native, projectRoot, { vars, runeKey: key })
      : await getArgsSchema(runeFile, runEffective, projectRoot, { ...isolateOpts, vars })
  } catch (err) {
    schemaError = err.message
    output.warn(`Could not load args schema for "${key}": ${err.message}`)
  }

  let repl = null
  if (replFile && only !== 'run') try {
    const { argsSchema, commandsSchema } = await getReplSchema(replFile, replEffective, [], projectRoot, { ...isolateOpts, vars })
    if (argsSchema !== null || commandsSchema !== null) repl = { argsSchema, commandsSchema }
  } catch (err) {
    output.warn(`Could not load REPL schema for "${key}": ${err.message}`)
  }

  const passThrough = native != null && schema == null && schemaError == null
  return { key, name: displayName, description: displayDescription, relativePath, runs, passThrough, schema, schemaError, repl }
}

/** `[{ path, description }]` — the index shape, deliberately without option detail. */
function commandRows(commands) {
  return flattenCommands(commands ?? []).map(r => ({ path: r.path, description: r.description }))
}

function directChildRows(node, path) {
  return (node?.commands ?? []).map(c => ({
    path: path ? `${path} ${c.name}` : c.name,
    description: c.description ?? '',
  }))
}

export async function handler({ key, path = [], format = 'text', projectRoot = process.cwd(), configRoot = projectRoot }) {
  let config
  try {
    config = loadConfig(configRoot)
  } catch (err) {
    output.error(`Config unreadable: ${err.message}`)
    process.exit(1)
    return
  }

  if (key == null) {
    const listed = await enumerateRunes(config)
    const entries = []
    let anyFailed = false

    for (const e of listed) {
      let docsEntry = null
      let error = null
      try {
        docsEntry = await resolveRuneDocs(config, e.key, projectRoot, configRoot)
        if (!docsEntry) error = 'rune could not be resolved'
        else if (docsEntry.schemaError) error = docsEntry.schemaError
      } catch (err) {
        error = err.message
      }
      if (error) {
        anyFailed = true
        entries.push({ ...e, error })
      } else {
        entries.push({ ...e, schema: docsEntry.schema })
      }
    }

    if (format === 'json') {
      process.stdout.write(JSON.stringify(entries.map(e => ({
        key: e.key,
        name: e.name,
        description: e.description,
        source: e.source,
        error: e.error ?? null,
        commands: e.error ? [] : commandRows(e.schema?.commands),
      })), null, 2) + '\n')
    } else {
      process.stdout.write(formatGlobalIndex(entries) + '\n')
    }

    if (anyFailed) process.exit(1)
    return
  }

  let docs
  try {
    docs = await resolveRuneDocs(config, key, projectRoot, configRoot)
  } catch (err) {
    output.warn(err.message)
    process.exit(1)
    return
  }

  if (!docs) {
    if (SUGGESTIONS[key]) {
      output.warn(`Unknown rune: "${key}". (Tip: Did you mean "${SUGGESTIONS[key]}"?)`)
    } else {
      output.warn(`Unknown rune: "${key}"`)
    }
    process.exit(1)
    return
  }

  const segments = path ?? []

  if (segments.length === 0) {
    if (format === 'json') {
      process.stdout.write(JSON.stringify({
        key: docs.key,
        name: docs.name,
        description: docs.description,
        relativePath: docs.relativePath,
        ...(docs.runs ? { runs: docs.runs } : {}),
        options: docs.schema?.options ?? [],
        positionals: docs.schema?.positionals ?? [],
        // Mirrors the text index: withheld while there are commands to drill into.
        examples: (docs.schema?.commands ?? []).length === 0 ? (docs.schema?.examples ?? []) : [],
        commands: commandRows(docs.schema?.commands),
        repl: docs.repl ? { commands: docs.repl.commandsSchema?.commands ?? [] } : null,
      }, null, 2) + '\n')
    } else {
      process.stdout.write(formatRuneIndex(docs.schema, {
        key: docs.key,
        name: docs.name,
        description: docs.description,
        relativePath: docs.relativePath,
        runs: docs.runs,
        passThrough: docs.passThrough,
        repl: docs.repl ? { commands: docs.repl.commandsSchema?.commands ?? [] } : null,
      }) + '\n')
    }
    return
  }

  const sel = selectNode(docs.schema, segments)
  if (!sel.node) {
    const lines = [`"${sel.failedAt}" is not a command of rune "${docs.key}"${sel.matchedPath ? ` at path "${sel.matchedPath}"` : ''}.`]
    lines.push('')
    lines.push(`  Available commands: ${sel.candidates.length ? sel.candidates.join(', ') : '(none)'}`)

    const isKnownRune = await resolveRuneDocs(config, sel.failedAt, projectRoot, configRoot).catch(() => null)
    if (isKnownRune) {
      lines.push('')
      lines.push(`  "${sel.failedAt}" is a known rune — run`)
      lines.push('  `crunes docs rune` for an index of all runes, or `crunes docs rune ' + sel.failedAt + '`.')
    }
    output.error(lines.join('\n'))
    process.exit(1)
    return
  }

  if (format === 'json') {
    process.stdout.write(JSON.stringify({
      path: sel.matchedPath,
      description: sel.node.description ?? null,
      positionals: sel.node.positionals ?? [],
      options: sel.node.options ?? [],
      examples: sel.node.examples ?? [],
      commands: directChildRows(sel.node, sel.matchedPath),
    }, null, 2) + '\n')
  } else {
    process.stdout.write(formatCommandPage(sel.node, { key: docs.key, path: sel.matchedPath }) + '\n')
  }
}

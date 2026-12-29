import { join, relative } from 'node:path'
import { CONFIG_HINT, loadConfig } from '../../core/config.js'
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
import { closestMatch } from '../../shared/closest-match.js'
import { isGlobMatch } from '../../shared/match.js'
import { fail, output } from '../../shared/output.js'
import { enumerateRunes } from '../../rune/enumerate.js'
import { formatRuneIndex, formatCommandPage, formatGlobalIndex, selectNode, flattenCommands } from '../help-render.js'
import { describeRunBlock, getRunBlockSchema, SEVERAL } from '../../rune/native/run-block.js'
import { isPathCommand, resolveInterpreter } from '../../rune/native/runtime.js'

/**
 * Resolve a rune key to everything the docs pages need. Returns null when unknown. `only` leaves the
 * schema of the other lifecycle ('run' or 'repl') out, and `signal` stops an args() that is still running.
 */
export async function resolveRuneDocs(config, key, projectRoot, configRoot, { only, signal } = {}) {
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
    const runeDef = pluginJson.runes?.[runeKey]
    if (!runeDef) return null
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
      ? await getRunBlockSchema(native, projectRoot, { vars, runeKey: key, signal })
      : await getArgsSchema(runeFile, runEffective, projectRoot, { ...isolateOpts, vars, signal })
  } catch (err) {
    schemaError = err.message
  }

  let repl = null
  if (replFile && only !== 'run' && !signal?.aborted) try {
    const { argsSchema, commandsSchema } = await getReplSchema(replFile, replEffective, [], projectRoot, { ...isolateOpts, vars, signal })
    if (argsSchema !== null || commandsSchema !== null) repl = { argsSchema, commandsSchema }
  } catch (err) {
    output.warn(`Could not load REPL schema for "${key}": ${err.message}`)
  }

  const passThrough = native != null && schema == null && schemaError == null
  return { key, name: displayName, description: displayDescription, relativePath, runs, passThrough, schema, schemaError, repl, vars, allow: runEffective.allow }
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

async function index(config, { format, projectRoot, configRoot }) {
  const entries = []
  for (const e of await enumerateRunes(config)) {
    let docs = null
    let error = null
    try {
      docs = await resolveRuneDocs(config, e.key, projectRoot, configRoot)
      error = docs ? docs.schemaError : 'rune could not be resolved'
    } catch (err) {
      error = err.message
    }
    entries.push(error ? { ...e, error } : { ...e, schema: docs.schema })
  }

  if (format === 'json') {
    process.stdout.write(JSON.stringify(entries.map(e => ({
      reference: e.key,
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
  if (entries.some(e => e.error)) process.exit(1)
}

const shownRepl = docs => docs.repl ? { commands: docs.repl.commandsSchema?.commands ?? [] } : null

const runeData = (reference, docs) => ({
  reference,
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
  repl: shownRepl(docs),
})

const commandData = (reference, path, node) => ({
  reference,
  path,
  description: node.description ?? null,
  positionals: node.positionals ?? [],
  options: node.options ?? [],
  examples: node.examples ?? [],
  commands: directChildRows(node, path),
})

/**
 * The rune a reference starts with and the commands behind it: `session.digest`. The key itself may
 * hold dots, so the longest one wins.
 */
async function findRune(reference, load) {
  for (let end = reference.length; end > 0; end = reference.lastIndexOf('.', end - 1)) {
    const docs = await load(reference.slice(0, end))
    if (docs) return { docs, path: reference.slice(end + 1) }
  }
  return null
}

/** What one reference stands for: `[{ reference, text, data }]`. Throws when there is nothing. */
async function pagesFor(reference, load, keys) {
  const found = await findRune(reference, load)
  if (!found) {
    const meant = closestMatch(reference.split('.')[0], keys)
    throw new Error(`Unknown rune: "${reference}".${meant ? ` Did you mean "${meant}"?` : ''} See: crunes docs rune`)
  }
  const { docs, path } = found
  if (docs.schemaError) throw Object.assign(new Error(`The arguments of "${docs.key}" are unknown: ${docs.schemaError}`), { code: 'FAILED' })
  if (!path) return [{ reference, text: formatRuneIndex(docs.schema, { ...docs, repl: shownRepl(docs) }), data: runeData(reference, docs) }]

  const command = (name, node) => ({ reference: `${docs.key}.${name.replaceAll(' ', '.')}`, text: formatCommandPage(node, { key: docs.key, path: name }), data: commandData(`${docs.key}.${name.replaceAll(' ', '.')}`, name, node) })
  if (path.includes('*')) {
    const matching = flattenCommands(docs.schema?.commands).filter(r => isGlobMatch(r.path.replaceAll(' ', '/'), path.replaceAll('.', '/')))
    if (matching.length) return matching.map(r => command(r.path, r.node))
    throw new Error(`"${docs.key}" has no command that matches "${path}". See: crunes docs rune ${docs.key}`)
  }
  const { node, matchedPath, failedAt, candidates } = selectNode(docs.schema, path.split('.'))
  if (node) return [command(matchedPath, node)]
  const meant = closestMatch(failedAt, candidates)
  throw new Error(`"${failedAt}" is not a command of ${matchedPath ? `"${docs.key} ${matchedPath}"` : `"${docs.key}"`}.${meant ? ` Did you mean "${meant}"?` : ''} Commands: ${candidates.join(', ') || '(none)'}`)
}

/** The help of runes and their commands: `crunes docs rune knowledge-base.read session.digest`. */
export async function handler({ references = [], format = 'text', projectRoot = process.cwd(), configRoot = projectRoot }) {
  let config
  try {
    config = loadConfig(configRoot)
  } catch (err) {
    return fail(`Config unreadable: ${err.message}`, { code: 'CONFIG_ERROR', hint: CONFIG_HINT })
  }
  if (!references.length) return index(config, { format, projectRoot, configRoot })

  const known = new Map()
  const load = async key => {
    if (!known.has(key)) known.set(key, await resolveRuneDocs(config, key, projectRoot, configRoot))
    return known.get(key)
  }
  const keys = (await enumerateRunes(config)).map(e => e.key)
  const pages = []
  for (const reference of references) {
    try {
      pages.push(...await pagesFor(reference, load, keys))
    } catch (err) {
      const before = pages.at(-1)?.data
      const isCommand = before?.commands?.some(c => c.path.split(' ').at(-1) === reference)
      const message = isCommand ? `"${reference}" is not a rune. A command follows its rune after a dot: ${before.reference}.${reference}` : err.message
      output.error(message)
      pages.push({ reference, error: { code: err.code === 'FAILED' ? 'FAILED' : 'NOT_FOUND', message } })
    }
  }

  const good = pages.filter(p => !p.error)
  if (format === 'json') process.stdout.write(JSON.stringify(pages.map(p => p.data ?? { reference: p.reference, error: p.error }), null, 2) + '\n')
  else if (good.length) process.stdout.write(good.map(p => `--- ${p.reference}\n${p.text}`).join('\n\n') + '\n')
  if (good.length < pages.length) process.exit(1)
}

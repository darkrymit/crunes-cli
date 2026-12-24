import { readFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { getStorePath } from '../store/index.js'
import { isPathCommand } from '../shared/command.js'
import { isInlineSchema, normaliseJsonSchema } from '../rune/native/schema.js'
import { closestMatch } from '../cli/argv.js'
import { allCommandsRun, commandRuns, runBlocks } from './rune-entry.js'
import { assertOperators, fold, settle } from './extend.js'
import { assertPlaceholders } from './placeholders.js'

const TOP_LEVEL_KEYS = ['format', 'name', 'runes', 'plugins', 'libraries', 'templates', 'marketplaces', 'settings', '$schema']
const RUNE_ENTRY_KEYS = ['run', 'args', 'repl', 'name', 'description', 'vars', 'plugin']
const TEMPLATE_ENTRY_KEYS = ['path', 'plugin', 'name', 'description', 'permissions']

function assertKnownKeys(obj, allowed, where, fileName) {
  for (const k of Object.keys(obj)) {
    if (!allowed.includes(k)) {
      const suggestion = closestMatch(k, allowed)
      const hint = suggestion ? ` Did you mean "${suggestion}"?` : ` Allowed: ${allowed.join(', ')}.`
      throw new Error(`${fileName}: ${where} has unknown key "${k}".${hint}`)
    }
  }
}

function isObject(item) {
  return item && typeof item === 'object' && !Array.isArray(item)
}

export const LAYER = Symbol.for('crunes.layer')
/** On a loaded config: the lowest layer that turns each package on, by list. */
export const ENABLED_IN = Symbol.for('crunes.enabledIn')

const BLOCKS = ['run', 'args', 'repl']

/**
 * Resolve every file a config section names against the layer's own base dir, before layers
 * are merged, so a higher layer that overrides one field keeps the file the lower layer meant.
 * Rune entries name files in blocks; templates keep `path`, and the global layer's default
 * template path (`templates/<key>`).
 */
function absolutizeSection(section, kind, baseDir, layer) {
  const out = {}
  for (const [key, entry] of Object.entries(section)) {
    if (!isObject(entry)) { out[key] = entry; continue }
    const copy = { ...entry, [LAYER]: layer }
    if (kind === 'templates') {
      const isPluginRef = Boolean(entry.plugin) || key.includes(':')
      if (entry.path) copy.path = resolve(baseDir, entry.path)
      else if (layer === 'global' && !isPluginRef) copy.path = resolve(baseDir, `templates/${key}`)
      out[key] = copy
      continue
    }
    const absolute = (value, isRun) => {
      const b = typeof value === 'string' ? { command: value } : { ...value }
      // A run command may be a program on PATH; every other block names a file.
      if (typeof b.command === 'string' && (!isRun || isPathCommand(b.command))) b.command = resolve(baseDir, b.command)
      return b
    }
    const absoluteRun = run => (Array.isArray(run) ? run.map(b => absolute(b, true)) : absolute(run, true))
    const withAbsoluteRuns = node => ({
      ...node,
      ...(node.run != null && { run: absoluteRun(node.run) }),
      ...(node.commands && { commands: node.commands.map(withAbsoluteRuns) }),
    })
    for (const block of BLOCKS) {
      if (entry[block] == null) continue
      if (block === 'args' && isInlineSchema(entry[block])) copy[block] = withAbsoluteRuns(entry[block])
      else copy[block] = block === 'run' ? absoluteRun(entry[block]) : absolute(entry[block], false)
    }
    out[key] = copy
  }
  return out
}

export function absolutizeEntryPaths(config, baseDir, layer) {
  const out = { ...config }
  if (isObject(config.runes))     out.runes     = absolutizeSection(config.runes, 'runes', baseDir, layer)
  if (isObject(config.templates)) out.templates = absolutizeSection(config.templates, 'templates', baseDir, layer)
  return out
}

/** A map of what is on and off, such as `plugins`. */
export function switches(map) {
  return isObject(map) ? { ...map } : {}
}

/** The packages a config turns on, in its `plugins` or its `libraries`. */
export function enabledKeys(config, list = 'plugins') {
  return Object.entries(switches(config?.[list]))
    .filter(([, enabled]) => enabled === true)
    .map(([key]) => key)
}

export function mergeConfigs(shared, local) {
  const merged = { ...shared }

  // 1. Merge Top-level Primitives & simple keys
  for (const [key, value] of Object.entries(local)) {
    if (key !== 'runes' && key !== 'templates' && key !== 'plugins' && key !== 'libraries') {
      merged[key] = value
    }
  }

  // 2. Merge 'runes'
  if (local.runes) {
    merged.runes = { ...shared.runes }
    for (const [key, localEntry] of Object.entries(local.runes)) {
      const sharedEntry = shared.runes?.[key]
      if (sharedEntry && isObject(sharedEntry) && isObject(localEntry)) {
        merged.runes[key] = {
          ...sharedEntry,
          ...localEntry,
          vars: fold(sharedEntry.vars, localEntry.vars, `runes["${key}"].vars`)
        }
        // Blocks merge key by key, so a layer that only adds grants keeps the command.
        for (const block of BLOCKS) {
          if (isObject(sharedEntry[block]) && isObject(localEntry[block]) &&
              !isInlineSchema(sharedEntry[block]) && !isInlineSchema(localEntry[block])) {
            const permissions = fold(sharedEntry[block].permissions, localEntry[block].permissions, `runes["${key}"].${block}.permissions`)
            merged.runes[key][block] = {
              ...sharedEntry[block],
              ...localEntry[block],
              ...(Object.keys(permissions).length && { permissions }),
            }
          }
        }
      } else {
        merged.runes[key] = localEntry
      }
    }
  }

  // 2b. Merge 'templates' (same shape as runes, no vars)
  if (local.templates) {
    merged.templates = { ...shared.templates }
    for (const [key, localEntry] of Object.entries(local.templates)) {
      const sharedEntry = shared.templates?.[key]
      merged.templates[key] = (isObject(sharedEntry) && isObject(localEntry))
        ? { ...sharedEntry, ...localEntry }
        : localEntry
    }
  }

  // 3. Merge 'plugins' and 'libraries' (boolean maps, last layer wins per key)
  for (const list of ['plugins', 'libraries']) {
    if (shared[list] || local[list]) merged[list] = { ...switches(shared[list]), ...switches(local[list]) }
  }

  return merged
}

const ISOLATE_MODULE = /\.rune\.m?js$/i
const RUN_BLOCK_KEYS = ['command', 'argv', 'cwd', 'env', 'permissions', 'output', 'pass', 'timeout']
const COMMAND_RUN_KEYS = ['command', 'argv', 'cwd', 'env', 'output', 'timeout']
const LIST_ITEM_KEYS = ['command', 'argv', 'cwd', 'env', 'timeout']
const ARGS_FILE = /\.(rune\.m?js|json)$/i
const ARGS_BLOCK_KEYS = ['command', 'permissions']
const PERMISSION_KEYS = ['allow', 'allow+', 'allow-', 'deny', 'deny+', 'deny-']
const REPL_BLOCK_KEYS = ['command', 'permissions', 'timeout']

/** What a `key-` list holds is matched against values as written, so it is never filled in. */
const withoutRemovals = map => Object.fromEntries(Object.entries(map).filter(([key]) => !key.endsWith('-')))

function validateBlockShape(where, block, allowedKeys, fileName) {
  if (typeof block === 'string') {
    if (block === '') throw new Error(`${fileName}: ${where} must not be empty`)
    return { command: block }
  }
  if (!isObject(block)) throw new Error(`${fileName}: ${where} must be a command string or an object with "command"`)
  const unknown = Object.keys(block).filter(k => !allowedKeys.includes(k))
  if (unknown.length) {
    throw new Error(`${fileName}: ${where} has unknown field${unknown.length > 1 ? 's' : ''} ${unknown.map(k => `"${k}"`).join(', ')} — allowed: ${allowedKeys.join(', ')}`)
  }
  if (block.command !== undefined && (typeof block.command !== 'string' || block.command === '')) {
    throw new Error(`${fileName}: ${where}.command must be a non-empty string`)
  }
  if (block.permissions != null) {
    const p = block.permissions
    if (!isObject(p) || Object.keys(p).some(k => !PERMISSION_KEYS.includes(k))) {
      throw new Error(`${fileName}: ${where}.permissions must be { "allow": [...], "deny": [...] }, each optionally as "allow+" or "allow-" to extend what is inherited — grants in a block are not scoped by lifecycle`)
    }
    assertOperators(p, `${fileName}: ${where}.permissions`)
    assertPlaceholders(withoutRemovals(p), `${fileName}: ${where}.permissions`)
  }
  return block
}

/** An optional duration setting: absent, or a positive number of seconds. */
export function assertSeconds(value, at) {
  if (value !== undefined && !(typeof value === 'number' && Number.isFinite(value) && value > 0)) {
    throw new Error(`${at} must be a number of seconds greater than 0`)
  }
}

/** What a script or program is started with: its fixed arguments, folder and environment. */
function validateStart(at, block) {
  if (block.argv != null && (!Array.isArray(block.argv) || block.argv.some(a => typeof a !== 'string'))) {
    throw new Error(`${at}.argv must be an array of strings`)
  }
  if (block.argv != null) assertPlaceholders(block.argv, `${at}.argv`)
  if (block.cwd !== undefined) {
    if (typeof block.cwd !== 'string' || block.cwd === '') throw new Error(`${at}.cwd must name a folder, relative to the project`)
    assertPlaceholders(block.cwd, `${at}.cwd`)
  }
  if (block.env !== undefined) {
    if (!isObject(block.env) || Object.values(block.env).some(v => typeof v !== 'string')) throw new Error(`${at}.env must be an object with text values`)
    assertPlaceholders(block.env, `${at}.env`)
  }
  assertSeconds(block.timeout, `${at}.timeout`)
}

/** A `run` that is a list, or that belongs to a command: scripts and programs only, named in full. */
function validateNativeRun(where, run, fileName) {
  const list = Array.isArray(run)
  if (list && run.length === 0) throw new Error(`${fileName}: ${where} must not be an empty list`)
  for (const [i, item] of (list ? run : [run]).entries()) {
    const at = list ? `${where}[${i}]` : where
    const block = validateBlockShape(at, item, list ? LIST_ITEM_KEYS : COMMAND_RUN_KEYS, fileName)
    if (block.command === undefined) throw new Error(`${fileName}: ${at} has no command`)
    if (ISOLATE_MODULE.test(block.command)) {
      throw new Error(`${fileName}: ${at} — a sandboxed module needs a rune of its own; start that one with { "command": "crunes", "argv": ["run", "<key>"] }`)
    }
    if (block.output !== undefined && block.output !== 'text' && block.output !== 'sections') throw new Error(`${fileName}: ${at}.output must be "text" or "sections"`)
    validateStart(`${fileName}: ${at}`, block)
  }
}

/** Refuse options and arguments that would reach a list of programs: nothing says which one they are for. */
function assertListsTakeNothing(where, node, inherited, fileName) {
  const takes = inherited || node.options?.length > 0
  if (Array.isArray(node.run) && (takes || node.positionals?.length > 0)) {
    throw new Error(`${fileName}: ${where} starts several programs, so it cannot take options or arguments, nor can what it belongs to`)
  }
  for (const [i, c] of (node.commands ?? []).entries()) assertListsTakeNothing(`${where}.commands[${i}]`, c, takes, fileName)
}

/** A plugin alias (`plugin`) or an override keyed `marketplace@plugin:rune`: it grants, it names no handler. */
function isPluginReference(runeKey, entry) {
  const runCommand = typeof entry.run === 'string' ? entry.run : entry.run?.command
  return entry.plugin != null || (runeKey.includes(':') && runCommand === undefined)
}

/**
 * Rules for a rune entry. A single layer may hold part of an entry — grants or vars for a rune
 * another layer declares — so `partial` skips only the checks that need the whole entry; the
 * merged config is checked in full.
 */
function validateEntry(runeKey, entry, fileName, partial) {
  const at = `runes["${runeKey}"]`
  assertKnownKeys(entry, RUNE_ENTRY_KEYS, at, fileName)
  if (isObject(entry.vars)) {
    assertOperators(entry.vars, `${fileName}: ${at}.vars`)
    assertPlaceholders(withoutRemovals(entry.vars), `${fileName}: ${at}.vars`, { only: 'env' })
  }

  if (isPluginReference(runeKey, entry)) {
    if (entry.plugin == null) {
      const pluginPart = runeKey.slice(0, runeKey.indexOf(':'))
      if (!pluginPart.includes('@')) {
        throw new Error(
          `${fileName}: ${at} is a plugin-rune override — but "${pluginPart}" is missing the marketplace ` +
          `prefix. Use the full "marketplace@plugin:${runeKey.slice(runeKey.indexOf(':') + 1)}" form.`
        )
      }
    }
    for (const name of ['run', 'repl']) {
      if (entry[name] == null) continue
      const b = validateBlockShape(`${at}.${name}`, entry[name], name === 'repl' ? REPL_BLOCK_KEYS : ['command', 'permissions'], fileName)
      if (b.command !== undefined) throw new Error(`${fileName}: ${at}.${name} — a plugin rune's handler comes from the plugin; this entry may only grant permissions and set vars or repl.timeout`)
      if (name === 'repl') assertSeconds(b.timeout, `${fileName}: ${at}.repl.timeout`)
    }
    if (entry.args != null) throw new Error(`${fileName}: ${at}.args — a plugin rune's schema comes from the plugin`)
    return
  }

  const several = Array.isArray(entry.run)
  if (several) {
    validateNativeRun(`${at}.run`, entry.run, fileName)
    if (entry.args != null) throw new Error(`${fileName}: ${at} starts several programs, so it cannot have an args block — nothing says which one an argument is for`)
  }
  const run = entry.run == null || several ? null : validateBlockShape(`${at}.run`, entry.run, RUN_BLOCK_KEYS, fileName)
  const commandsRun = isInlineSchema(entry.args) && allCommandsRun(entry.args)
  if (!partial && !several && (run == null ? !commandsRun : run.command === undefined)) {
    throw new Error(
      `${fileName}: ${at} has no run block naming its command in any config layer — a rune runs only what its entry declares.`
    )
  }
  if (run) validateStart(`${fileName}: ${at}.run`, run)
  const runIsIsolate = run?.command !== undefined && ISOLATE_MODULE.test(run.command)
  if (run?.permissions != null && run.command !== undefined && !runIsIsolate) {
    throw new Error(`${fileName}: ${at}.run.permissions — "${run.command}" runs natively with full access, so grants would not apply to it. Remove the block, or use a *.rune.js module to run in the sandbox`)
  }
  if (runIsIsolate && (run.cwd !== undefined || run.env !== undefined)) {
    throw new Error(`${fileName}: ${at}.run — cwd and env are for scripts and programs; a sandboxed module has neither`)
  }
  if (run?.output !== undefined) {
    if (run.output !== 'text' && run.output !== 'sections') throw new Error(`${fileName}: ${at}.run.output must be "text" or "sections"`)
    if (runIsIsolate) throw new Error(`${fileName}: ${at}.run.output — an isolate module returns sections itself; output applies to native handlers`)
  }

  if (run?.pass !== undefined) {
    if (run.pass !== 'raw' && run.pass !== 'mapped') throw new Error(`${fileName}: ${at}.run.pass must be "raw" or "mapped"`)
    if (runIsIsolate) throw new Error(`${fileName}: ${at}.run.pass — an isolate module receives parsed arguments itself; pass applies to native handlers`)
    if (run.pass === 'mapped' && entry.args == null && !partial) {
      throw new Error(`${fileName}: ${at}.run.pass is "mapped" but the rune has no args block — mapped arguments are built from the schema`)
    }
  }

  if (entry.args != null && isInlineSchema(entry.args)) {
    try { normaliseJsonSchema(entry.args, `${at}.args`, { ownRuns: true }) } catch (err) { throw new Error(`${fileName}: ${err.message}`) }
    for (const { path, run: own } of commandRuns(entry.args)) validateNativeRun(`${at}.args, command "${path.join(' ')}": run`, own, fileName)
    assertListsTakeNothing(`${at}.args`, entry.args, false, fileName)
    if (runIsIsolate) {
      throw new Error(`${fileName}: ${at}.args — an isolate run module declares its schema with its own args export; an args block is for native handlers`)
    }
  } else if (entry.args != null) {
    const args = validateBlockShape(`${at}.args`, entry.args, ARGS_BLOCK_KEYS, fileName)
    if (args.command === undefined && !partial) throw new Error(`${fileName}: ${at}.args has no command in any config layer`)
    if (args.command !== undefined && !ARGS_FILE.test(args.command)) {
      throw new Error(`${fileName}: ${at}.args.command must be a *.rune.js module exporting args(builder), or a .json schema`)
    }
    if (runIsIsolate) {
      throw new Error(`${fileName}: ${at}.args — an isolate run module declares its schema with its own args export; an args block is for native handlers`)
    }
  }

  if (entry.repl != null) {
    const repl = validateBlockShape(`${at}.repl`, entry.repl, REPL_BLOCK_KEYS, fileName)
    if (repl.command === undefined && !partial) throw new Error(`${fileName}: ${at}.repl has no command in any config layer`)
    if (repl.command !== undefined && !ISOLATE_MODULE.test(repl.command)) {
      throw new Error(`${fileName}: ${at}.repl.command must be a *.rune.js module — a REPL runs in the isolate`)
    }
    assertSeconds(repl.timeout, `${fileName}: ${at}.repl.timeout`)
  }
}

/**
 * Resolve `+` and `-` on the project's own runes once every layer is merged: nothing lies beneath
 * them. A plugin rune keeps its operations pending, because the plugin's defaults do.
 */
function settleEntries(config) {
  for (const [runeKey, entry] of Object.entries(config.runes ?? {})) {
    if (!isObject(entry) || isPluginReference(runeKey, entry)) continue
    const copy = { ...entry }
    if (isObject(copy.vars)) copy.vars = settle(copy.vars)
    for (const block of BLOCKS) {
      if (isObject(copy[block]) && isObject(copy[block].permissions)) {
        copy[block] = { ...copy[block], permissions: settle(copy[block].permissions) }
      }
    }
    config.runes[runeKey] = copy
  }
}

/** Whole-entry checks, once every layer has been merged. */
export function validateMergedRunBlocks(config, label = 'config') {
  for (const [runeKey, entry] of Object.entries(config.runes ?? {})) {
    if (isObject(entry)) validateEntry(runeKey, entry, label, false)
  }
}

/** How crunes itself behaves for one person, on this computer. */
function validateSettings(settings, fileName) {
  if (!isObject(settings)) throw new Error(`${fileName}: settings must be an object`)
  assertKnownKeys(settings, ['history'], 'settings', fileName)
  if (settings.history !== undefined && typeof settings.history !== 'boolean') {
    throw new Error(`${fileName}: settings.history must be true or false, got ${JSON.stringify(settings.history)}`)
  }
}

export function validateConfig(config, fileName = 'config.json') {
  if (isObject(config)) {
    assertKnownKeys(config, TOP_LEVEL_KEYS, 'config', fileName)
  }

  if (config.settings !== undefined) validateSettings(config.settings, fileName)

  if (config.runes && typeof config.runes === 'object') {
    for (const [runeKey, entry] of Object.entries(config.runes)) {
      if (!isObject(entry)) continue
      if (entry.path !== undefined || entry.permissions !== undefined) {
        throw new Error(`${fileName}: runes["${runeKey}"] uses unsupported legacy fields (path / permissions); declare a run block instead.`)
      }
      validateEntry(runeKey, entry, fileName, true)
    }
  }

  if (config.templates && isObject(config.templates)) {
    for (const [tplKey, entry] of Object.entries(config.templates)) {
      if (isObject(entry)) assertKnownKeys(entry, TEMPLATE_ENTRY_KEYS, `templates["${tplKey}"]`, fileName)
    }
  }

  for (const list of ['plugins', 'libraries']) {
    for (const [key, value] of Object.entries(switches(config[list]))) {
      if (typeof value !== 'boolean') {
        throw new Error(`${fileName}: ${list}["${key}"] must be true or false, got ${JSON.stringify(value)}`)
      }
    }
  }
}

export function normaliseRune(entry) {
  return entry
}

export function getRune(config, key) {
  const raw = (config.runes ?? {})[key]
  if (raw == null) return null
  return normaliseRune(raw)
}

/** Beside an error from loadConfig(), which names the file and what is wrong in it. */
export const CONFIG_HINT = 'Fix the file named above, then check it with: crunes doctor'

export const ROOTLESS = Symbol.for('crunes.rootless')

function readLayer(filePath, label, base, layer, unsaved) {
  let parsed
  if (unsaved?.filePath === filePath) {
    parsed = structuredClone(unsaved.raw)
  } else {
    if (!existsSync(filePath)) return null
    try {
      parsed = JSON.parse(readFileSync(filePath, 'utf8'))
    } catch (err) {
      throw new Error(`${label} is invalid JSON: ${err.message}`)
    }
  }
  validateConfig(parsed, label, { base, layer })
  // A project everyone shares must not decide what is recorded on each one's computer.
  if (layer !== 'global' && parsed.settings !== undefined) {
    throw new Error(`${label}: settings belong in the global config (${join(getStorePath(), 'config.json')})`)
  }
  return parsed
}

export function loadConfig(dir, { unsaved = null } = {}) {
  const layers = []
  const enabledIn = { plugins: {}, libraries: {} }
  const noteEnabled = (raw, layer) => {
    for (const [list, layerOf] of Object.entries(enabledIn)) for (const key of enabledKeys(raw, list)) layerOf[key] ??= layer
  }

  if (process.env.CRUNES_NO_GLOBAL !== '1') {
    const storeRoot = getStorePath()
    const globalPath = join(storeRoot, 'config.json')
    const globalRaw = readLayer(globalPath, globalPath, storeRoot, 'global', unsaved)
    noteEnabled(globalRaw, 'global')
    if (globalRaw) layers.push(absolutizeEntryPaths(globalRaw, storeRoot, 'global'))
  }

  const sharedRaw = readLayer(join(dir, '.crunes', 'config.json'), 'config.json', dir, 'project', unsaved)
  const rootless = sharedRaw === null
  noteEnabled(sharedRaw, 'project')

  if (sharedRaw) {
    layers.push(absolutizeEntryPaths(sharedRaw, dir, 'project'))
    const localRaw = readLayer(join(dir, '.crunes', 'config.local.json'), 'config.local.json', dir, 'local', unsaved)
    noteEnabled(localRaw, 'local')
    if (localRaw) layers.push(absolutizeEntryPaths(localRaw, dir, 'local'))
  }

  const merged = layers.reduce((acc, layer) => mergeConfigs(acc, layer), {})
  settleEntries(merged)
  validateMergedRunBlocks(merged, 'config (merged layers)')
  merged[ROOTLESS] = rootless
  merged[ENABLED_IN] = enabledIn
  return merged
}

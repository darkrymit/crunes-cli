import { getConfigPath, readRawConfig, writeRawConfig } from '../config-writer.js'
import { validateConfig, mergeConfigs, loadConfig } from '../config.js'
import { output } from '../../shared/output.js'
import { grantWarnings } from '../../rune/permissions/grant-advice.js'
import { closestMatch } from '../../shared/closest-match.js'

const VALID_LAYERS = new Set(['global', 'project', 'local'])

function assertLayer(layer) {
  if (layer && !VALID_LAYERS.has(layer)) {
    output.error(`Invalid layer "${layer}". Expected: global, project, local.`)
    process.exit(2)
  }
}

function parseJsonValue(raw) {
  try {
    return JSON.parse(raw)
  } catch {
    return raw
  }
}

const isObject = v => v != null && typeof v === 'object' && !Array.isArray(v)

/** The keys a dotted path walks through, or null. A key may itself hold dots, so longer keys win. */
function findKeys(obj, parts) {
  if (obj == null || typeof obj !== 'object') return null
  for (let n = parts.length; n > 0; n--) {
    const key = parts.slice(0, n).join('.')
    if (!Object.hasOwn(obj, key)) continue
    if (n === parts.length) return [key]
    const rest = findKeys(obj[key], parts.slice(n))
    if (rest) return [key, ...rest]
  }
  return null
}

/**
 * The keys to write a dotted path to. What follows `vars` is one var name, dots included, unless it
 * reaches into an object var that is already there.
 */
function keysToWrite(obj, parts) {
  const found = findKeys(obj, parts)
  if (found) return found
  const at = parts[0] === 'runes' ? parts.indexOf('vars', 2) : -1
  if (at === -1 || at === parts.length - 1) return parts
  const rune = parts.slice(1, at).join('.')
  const name = parts.slice(at + 1)
  const vars = obj.runes?.[rune]?.vars
  for (let n = name.length - 1; n > 0; n--) {
    const key = name.slice(0, n).join('.')
    if (isObject(vars?.[key])) return ['runes', rune, 'vars', key, ...name.slice(n)]
  }
  return ['runes', rune, 'vars', name.join('.')]
}

function getByPath(obj, dotPath) {
  const keys = findKeys(obj, dotPath.split('.'))
  if (!keys) return { found: false, value: undefined }
  return { found: true, value: keys.reduce((cur, key) => cur[key], obj) }
}

function setByPath(obj, dotPath, value) {
  const keys = keysToWrite(obj, dotPath.split('.'))
  let cur = obj
  for (const key of keys.slice(0, -1)) {
    if (!isObject(cur[key])) cur[key] = {}
    cur = cur[key]
  }
  cur[keys.at(-1)] = value
}

function unsetByPath(obj, dotPath) {
  const keys = findKeys(obj, dotPath.split('.'))
  if (!keys) return false
  delete keys.slice(0, -1).reduce((cur, key) => cur[key], obj)[keys.at(-1)]
  return true
}

function loadLayers({ configRoot, layer }) {
  const order = layer ? [layer] : ['global', 'project', 'local']
  const loaded = []
  for (const l of order) {
    const filePath = getConfigPath({ configRoot, layer: l })
    const raw = readRawConfig(filePath)
    if (raw) loaded.push({ layer: l, filePath, raw })
  }
  const merged = loaded.reduce((acc, item) => mergeConfigs(acc, item.raw), {})
  return { loaded, merged }
}

function findOrigin(loaded, dotPath) {
  let origin = null
  for (const item of loaded) {
    if (getByPath(item.raw, dotPath).found) {
      origin = { layer: item.layer, path: item.filePath }
    }
  }
  return origin
}

function readLayerForWrite(configRoot, layer) {
  const filePath = getConfigPath({ configRoot, layer })
  const raw = readRawConfig(filePath)
  if (raw === null) {
    // Only a project has to be made on purpose.
    if (layer !== 'project') return { filePath, raw: {} }
    output.error(`No config found at ${filePath}. Run: crunes init`)
    process.exit(1)
  }
  return { filePath, raw }
}

/** Why crunes could not read the config with this layer in it, or null. */
function problemWith({ filePath, raw, configRoot }) {
  try {
    validateConfig(raw, filePath)
    loadConfig(configRoot, { unsaved: { filePath, raw } })
    return null
  } catch (err) {
    return err.message
  }
}

/**
 * Write a layer, unless that would leave a config crunes cannot read: every rune would fail, not
 * only the one that was changed. A config that is broken already may be repaired step by step.
 */
async function save({ filePath, raw, configRoot }) {
  const problem = problemWith({ filePath, raw, configRoot })
  if (problem && !problemWith({ filePath, raw: readRawConfig(filePath) ?? {}, configRoot })) {
    throw new Error(`Not saved, because crunes could not read the config any more: ${problem}`)
  }
  await writeRawConfig(filePath, raw)
  if (problem) output.warn(`The config still cannot be read: ${problem}`)
}

export async function getHandler({ path: dotPath, layer, showOrigin = false, format = 'text', configRoot = process.cwd() }) {
  assertLayer(layer)
  const { loaded, merged } = loadLayers({ configRoot, layer })
  const res = getByPath(merged, dotPath)
  if (!res.found) {
    output.error(`Config key not found: "${dotPath}"`)
    process.exit(1)
  }
  const origin = showOrigin ? findOrigin(loaded, dotPath) : null
  if (format === 'json') {
    process.stdout.write(JSON.stringify({ path: dotPath, value: res.value, ...(origin ? { origin } : {}) }, null, 2) + '\n')
    return
  }
  const formatted = typeof res.value === 'object' ? JSON.stringify(res.value, null, 2) : String(res.value)
  process.stdout.write(formatted + '\n')
  if (origin) process.stdout.write(`origin: ${origin.layer} (${origin.path})\n`)
}

export async function setHandler({ path: dotPath, value, layer = 'project', configRoot = process.cwd() }) {
  assertLayer(layer)
  const { filePath, raw } = readLayerForWrite(configRoot, layer)
  const parsed = parseJsonValue(value)
  setByPath(raw, dotPath, parsed)
  await save({ filePath, raw, configRoot })
  output.success(`Set ${dotPath} in ${layer} (${filePath})`)
}

export async function unsetHandler({ path: dotPath, layer = 'project', configRoot = process.cwd() }) {
  assertLayer(layer)
  const { filePath, raw } = readLayerForWrite(configRoot, layer)
  const removed = unsetByPath(raw, dotPath)
  if (!removed) {
    output.error(`Config key not found in ${layer}: "${dotPath}"`)
    process.exit(1)
  }
  await save({ filePath, raw, configRoot })
  output.success(`Unset ${dotPath} in ${layer} (${filePath})`)
}

export async function listHandler({ layer, showOrigin = false, format = 'text', configRoot = process.cwd() }) {
  assertLayer(layer)
  const { loaded, merged } = loadLayers({ configRoot, layer })
  if (format === 'json') {
    const out = showOrigin
      ? { config: merged, layers: loaded.map(l => ({ layer: l.layer, path: l.filePath })) }
      : merged
    process.stdout.write(JSON.stringify(out, null, 2) + '\n')
    return
  }
  if (showOrigin) {
    for (const l of loaded) process.stdout.write(`# ${l.layer}: ${l.filePath}\n`)
  }
  process.stdout.write(JSON.stringify(merged, null, 2) + '\n')
}

/** A mistyped name would only be reported as an entry without a run block. */
async function assertRuneExists(rune, configRoot) {
  let config
  try {
    config = loadConfig(configRoot)
  } catch {
    return // Broken already: save() decides.
  }
  if (config.runes?.[rune] || /@[^:]+:/.test(rune)) return
  const { grantKey } = await import('../../rune/resolver.js')
  const full = await grantKey(config, rune)
  const meant = full === rune ? closestMatch(rune, Object.keys(config.runes ?? {})) : full
  throw new Error(`Not saved: there is no rune "${rune}" in this config.${meant ? ` Did you mean "${meant}"?` : ' See: crunes list'}`)
}

export async function grantHandler({ rune, grant, kind, repl = false, layer = 'project', configRoot = process.cwd() }) {
  assertLayer(layer)
  const { filePath, raw } = readLayerForWrite(configRoot, layer)
  await assertRuneExists(rune, configRoot)
  const block = repl ? 'repl' : 'run'
  raw.runes ??= {}
  raw.runes[rune] ??= {}
  const entry = raw.runes[rune]
  if (typeof entry[block] === 'string') {
    entry[block] = { command: entry[block] }
  }
  entry[block] ??= {}
  entry[block].permissions ??= {}
  // Extend what is inherited — a plain list would replace the grants a plugin ships.
  const list = kind in entry[block].permissions ? kind : `${kind}+`
  entry[block].permissions[list] ??= []
  if (!entry[block].permissions[list].includes(grant)) {
    entry[block].permissions[list].push(grant)
  }
  await save({ filePath, raw, configRoot })
  output.success(`Added ${list} "${grant}" to ${rune}.${block} in ${layer} (${filePath})`)
  const [{ loadRegistry }, { shortName }] = await Promise.all([import('../../package/registry.js'), import('../../package/kinds.js')])
  const { libraries } = await loadRegistry()
  for (const warning of grantWarnings(grant, kind, Object.keys(libraries).map(shortName))) output.warn(warning)
}

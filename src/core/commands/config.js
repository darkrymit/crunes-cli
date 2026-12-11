import { getConfigPath, readRawConfig, writeRawConfig } from '../config-writer.js'
import { validateConfig, mergeConfigs } from '../config.js'
import { output } from '../../shared/output.js'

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

function getByPath(obj, dotPath) {
  const parts = dotPath.split('.')
  let cur = obj
  for (const p of parts) {
    if (cur == null || typeof cur !== 'object' || !(p in cur)) return { found: false, value: undefined }
    cur = cur[p]
  }
  return { found: true, value: cur }
}

function setByPath(obj, dotPath, value) {
  const parts = dotPath.split('.')
  let cur = obj
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i]
    if (cur[p] == null || typeof cur[p] !== 'object' || Array.isArray(cur[p])) {
      cur[p] = {}
    }
    cur = cur[p]
  }
  cur[parts[parts.length - 1]] = value
}

function unsetByPath(obj, dotPath) {
  const parts = dotPath.split('.')
  let cur = obj
  for (let i = 0; i < parts.length - 1; i++) {
    const p = parts[i]
    if (cur == null || typeof cur !== 'object' || !(p in cur)) return false
    cur = cur[p]
  }
  const last = parts[parts.length - 1]
  if (cur == null || typeof cur !== 'object' || !(last in cur)) return false
  delete cur[last]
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
    if (layer === 'local') return { filePath, raw: {} }
    output.error(`No config found at ${filePath}. Run: crunes init${layer === 'global' ? ' -g' : ''}`)
    process.exit(1)
  }
  return { filePath, raw }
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
  validateConfig(raw, filePath)
  await writeRawConfig(filePath, raw)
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
  validateConfig(raw, filePath)
  await writeRawConfig(filePath, raw)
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

export async function grantHandler({ rune, grant, kind, repl = false, layer = 'project', configRoot = process.cwd() }) {
  assertLayer(layer)
  const { filePath, raw } = readLayerForWrite(configRoot, layer)
  const block = repl ? 'repl' : 'run'
  raw.runes ??= {}
  raw.runes[rune] ??= {}
  const entry = raw.runes[rune]
  if (typeof entry[block] === 'string') {
    entry[block] = { command: entry[block] }
  }
  entry[block] ??= {}
  entry[block].permissions ??= {}
  entry[block].permissions[kind] ??= []
  if (!entry[block].permissions[kind].includes(grant)) {
    entry[block].permissions[kind].push(grant)
  }
  validateConfig(raw, filePath)
  await writeRawConfig(filePath, raw)
  output.success(`Added ${kind} "${grant}" to ${rune}.${block} in ${layer} (${filePath})`)
}

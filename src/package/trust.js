import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { blockOf } from '../core/rune-entry.js'
import { isPathCommand } from '../shared/command.js'
import { isInlineSchema } from '../rune/native/schema.js'
import { listOf } from './kinds.js'
import { loadRegistry, saveRegistry } from './registry.js'

const ISOLATE_MODULE = /\.rune\.m?js$/i
/** Not code of the package: what is installed into it, and what programs leave behind. */
const SKIPPED = /^(\..*|node_modules|__pycache__)$/

/** A plugin rune whose run block names a script or program: it runs outside the sandbox. */
export function isNativeRune(rune) {
  const command = blockOf(rune, 'run')?.command
  return typeof command === 'string' && !ISOLATE_MODULE.test(command)
}

const inside = (dir, file) => path.isAbsolute(file) ? file : path.join(dir, file)

/** The file a native plugin rune runs, or null when it names a program on PATH. */
function nativeRuneFile(dir, rune) {
  const { command } = blockOf(rune, 'run')
  return isPathCommand(command) ? inside(dir, command) : null
}

/** The schema file a native plugin rune names in `args`, or null when it is inline or absent. */
const argsFile = (dir, rune) => rune.args == null || isInlineSchema(rune.args) ? null : inside(dir, blockOf(rune, 'args').command)

/**
 * The code of a package that runs outside the sandbox, with the user's full access: the native runes
 * of a plugin and the native half of a library. Each part has a name, what it runs and, unless that is
 * a program on PATH, its file.
 */
export function nativeParts(dir, manifest) {
  const runes = Object.entries(manifest.runes ?? {}).filter(([, rune]) => isNativeRune(rune))
  const parts = runes.map(([key, rune]) => {
    const run = blockOf(rune, 'run')
    return { name: `rune "${key}"`, runs: [run.command, ...(run.argv ?? [])].join(' '), file: nativeRuneFile(dir, rune), declared: { run, args: rune.args ?? null }, extra: argsFile(dir, rune) }
  })
  if (manifest.native) parts.push({ name: 'native half', runs: manifest.native, file: path.join(dir, manifest.native), declared: { native: manifest.native }, extra: null })
  return parts
}

function filesIn(folder) {
  return readdirSync(folder, { withFileTypes: true })
    .filter(({ name }) => !SKIPPED.test(name))
    .flatMap(entry => entry.isDirectory() ? filesIn(path.join(folder, entry.name)) : [path.join(folder, entry.name)])
}

/** Every file native code consists of: the folder each part is in, whole, because it may load any of it. */
export function nativeFiles(dir, manifest) {
  const files = new Set()
  for (const { file, extra } of nativeParts(dir, manifest)) {
    if (extra) files.add(extra)
    if (!file) continue
    files.add(file)
    try { filesIn(path.dirname(file)).forEach(found => files.add(found)) } catch { /* the missing file counts as such */ }
  }
  return [...files].sort()
}

const sha = content => createHash('sha256').update(content).digest('hex')

/** What trust is granted to: how the parts are declared, and the content of each file. */
export function nativeCode(dir, manifest) {
  const content = file => { try { return sha(readFileSync(file)) } catch { return 'missing' } }
  return {
    declared: sha(JSON.stringify(nativeParts(dir, manifest).map(({ name, declared }) => [name, declared]))),
    files: Object.fromEntries(nativeFiles(dir, manifest).map(file => [path.relative(dir, file).replace(/\\/g, '/'), content(file)])),
  }
}

/**
 * Whether the native code of an installed package is `trusted`, `untrusted` (never trusted) or
 * `changed` since then, with what changed. Null for a package without any.
 */
export function trustOf(entry, manifest) {
  if (!nativeParts(entry.path, manifest).length) return null
  const { trusted } = entry
  if (!trusted) return { state: 'untrusted', changed: [] }
  const now = nativeCode(entry.path, manifest)
  const changed = [...new Set([...Object.keys(trusted.files), ...Object.keys(now.files)])].filter(file => trusted.files[file] !== now.files[file])
  if (trusted.declared !== now.declared) changed.push('.crunes-package/manifest.json')
  return { state: changed.length ? 'changed' : 'trusted', changed }
}

export async function recordTrust(kind, key, manifest) {
  const registry = await loadRegistry()
  const entry = registry[listOf(kind)][key]
  if (!entry) throw new Error(`The ${kind} "${key}" is not installed`)
  entry.trusted = { ...nativeCode(entry.path, manifest), at: new Date().toISOString() }
  await saveRegistry(registry)
}

/** Refuses native code that is not trusted as it is now. `what` names it, such as `The rune "a@b:c"`. */
export function assertTrusted({ kind, key, entry, manifest, what }) {
  const trust = trustOf(entry, manifest)
  if (!trust || trust.state === 'trusted') return
  const why = trust.state === 'changed'
    ? `has code that changed since you trusted it: ${trust.changed.slice(0, 5).join(', ')}${trust.changed.length > 5 ? ` and ${trust.changed.length - 5} more` : ''}.`
    : 'runs outside the sandbox, with your full access, and is not trusted yet.'
  throw new Error(`${what} ${why}\nReview it and trust it with: crunes ${kind} trust ${key}`)
}

const SHOWN_LINES = 80

/** A file and its content, cut to what fits a review. */
export function scriptLines(file) {
  const lines = [`  file: ${file}`, '']
  let content
  try { content = readFileSync(file, 'utf8') } catch { return [...lines, '  (the file is missing)'] }
  const all = content.replace(/\n$/, '').split('\n')
  for (const line of all.slice(0, SHOWN_LINES)) lines.push(`  │ ${line}`)
  if (all.length > SHOWN_LINES) lines.push(`  │ … ${all.length - SHOWN_LINES} more lines — read the whole file before trusting it`)
  return lines
}

/** What a user reads before trusting: each part with its code, then what else is in its folder. */
export function describeNativeCode(dir, manifest) {
  const parts = nativeParts(dir, manifest)
  const lines = []
  for (const { name, runs, file } of parts) {
    lines.push(`${name} runs ${runs}${file ? '' : '  (a program on PATH)'}`)
    if (file) lines.push(...scriptLines(file), '')
  }
  const shown = new Set(parts.map(({ file }) => file))
  const others = nativeFiles(dir, manifest).filter(file => !shown.has(file)).map(file => path.relative(dir, file).replace(/\\/g, '/'))
  if (others.length) lines.push(`Also covered: ${others.join(', ')}`, '')
  const packages = Object.entries(manifest.dependencies ?? {}).map(([name, version]) => `${name} ${version}`)
  if (packages.length) lines.push(`Not covered: the npm packages it uses, ${packages.join(', ')}`, '')
  return lines.join('\n')
}

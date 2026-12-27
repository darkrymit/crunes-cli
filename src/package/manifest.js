import fs from 'node:fs/promises'
import path from 'node:path'
import { isInlineSchema, normaliseJsonSchema } from '../rune/native/schema.js'
import { assertPlaceholders, usesEnv } from '../core/placeholders.js'
import { assertSeconds } from '../core/config.js'
import { KINDS } from './kinds.js'

export const MANIFEST_PATH = '.crunes-package/manifest.json'

/** The .crunes-package/manifest.json of a package, checked. It must be of the given kind. */
export async function loadManifest(packageDir, kind = 'plugin') {
  const json = JSON.parse(await fs.readFile(path.join(packageDir, '.crunes-package', 'manifest.json'), 'utf8'))
  validateManifest(json)
  if (json.kind !== kind) throw new Error(`${MANIFEST_PATH}: this is a ${json.kind}, not a ${kind}`)
  return json
}

const ISOLATE_MODULE = /\.rune\.m?js$/i
const ARGS_FILE = /\.(rune\.m?js|json)$/i
const RUNE_KEYS = ['name', 'description', 'run', 'repl', 'args', 'vars']
const RUNE_BLOCK_KEYS = {
  run: ['command', 'argv', 'permissions', 'output', 'pass', 'timeout'],
  repl: ['command', 'permissions', 'timeout'],
}

const JS_FILE = /\.m?js$/
const LIBRARY_KEYS = ['format', 'kind', 'main', 'native', 'types', 'dependencies', 'libraries']

const isFileInside = (file, extension) =>
  typeof file === 'string' && extension.test(file) && !path.isAbsolute(file) && !path.normalize(file).startsWith('..')

function validateLibrary(json) {
  const unknown = Object.keys(json).filter(key => !LIBRARY_KEYS.includes(key))
  if (unknown.length) throw new Error(`${MANIFEST_PATH}: a library has no field ${unknown.map(key => `"${key}"`).join(', ')}`)
  if (!isFileInside(json.main, JS_FILE)) throw new Error(`${MANIFEST_PATH}: main must be a .js file in the library: what runes import`)
  if (json.native != null && !isFileInside(json.native, JS_FILE)) throw new Error(`${MANIFEST_PATH}: native must be a .js file in the library`)
  if (json.types != null && !isFileInside(json.types, /\.d\.ts$/)) throw new Error(`${MANIFEST_PATH}: types must be a .d.ts file in the library`)
}

export function validateManifest(json) {
  if (json.format !== '1') throw new Error(`${MANIFEST_PATH}: unsupported format "${json.format}" (expected "1")`)
  if (!Object.hasOwn(KINDS, json.kind)) throw new Error(`${MANIFEST_PATH}: kind must be one of ${Object.keys(KINDS).join(', ')}`)
  if (json.libraries !== undefined && !(Array.isArray(json.libraries) && json.libraries.every(name => typeof name === 'string' && name))) {
    throw new Error(`${MANIFEST_PATH}: libraries must be a list of names, such as ["db"]`)
  }
  if (json.kind === 'library') return validateLibrary(json)
  if (!json.runes || typeof json.runes !== 'object') throw new Error(`${MANIFEST_PATH}: "runes" must be an object`)

  for (const [key, rune] of Object.entries(json.runes)) {
    const at = `${MANIFEST_PATH}: rune "${key}"`
    if (!rune || typeof rune !== 'object' || Array.isArray(rune)) throw new Error(`${at} must be an object`)
    const unknownKeys = Object.keys(rune).filter(k => !RUNE_KEYS.includes(k))
    if (unknownKeys.length) throw new Error(`${at} has unknown field ${unknownKeys.map(k => `"${k}"`).join(', ')}`)
    if (rune.run == null) throw new Error(`${at} has no run block`)
    for (const mode of ['run', 'repl']) {
      if (rune[mode] == null) continue
      const block = typeof rune[mode] === 'string' ? { command: rune[mode] } : rune[mode]
      if (typeof block !== 'object' || Array.isArray(block)) throw new Error(`${at}: ${mode} must be a module path or { "command", "permissions" }`)
      const unknown = Object.keys(block).filter(k => !RUNE_BLOCK_KEYS[mode].includes(k))
      if (unknown.length) throw new Error(`${at}: ${mode} has unknown field ${unknown.map(k => `"${k}"`).join(', ')}`)
      if (typeof block.command !== 'string' || block.command === '') throw new Error(`${at}: ${mode}.command must be a non-empty string`)
      const isolate = ISOLATE_MODULE.test(block.command)
      if (mode === 'repl' && !isolate) throw new Error(`${at}: repl.command must be a *.rune.js module in the plugin`)
      assertSeconds(block.timeout, `${at}: ${mode}.timeout`)
      const perms = block.permissions
      if (perms != null && !isolate) {
        throw new Error(`${at}: ${mode}.permissions — "${block.command}" runs natively with full access, so grants would not apply to it`)
      }
      if (perms != null && (typeof perms !== 'object' || Array.isArray(perms) || Object.keys(perms).some(k => k !== 'allow' && k !== 'deny'))) {
        throw new Error(`${at}: ${mode}.permissions must be { "allow": [...], "deny": [...] }`)
      }
      assertPlaceholders(perms ?? {}, `${at}: ${mode}.permissions`)
      assertPlaceholders(block.argv ?? [], `${at}: ${mode}.argv`)
      if (isolate && ['argv', 'output', 'pass'].some(k => block[k] !== undefined)) {
        throw new Error(`${at}: ${mode} — argv, output and pass apply to a native handler, not an isolate module`)
      }
    }
    // A rune reads its vars without a grant, so an env value among them would reach the plugin
    // without an env.read rule for the user to consent to.
    if (rune.vars != null) {
      assertPlaceholders(rune.vars, `${at}: vars`, { only: 'env' })
      if (usesEnv(rune.vars)) throw new Error(`${at}: vars must not read the environment — request env.read and read it in the rune`)
    }
    // A native rune may carry an argument schema, as a project script rune does.
    if (rune.args != null) {
      const run = typeof rune.run === 'string' ? { command: rune.run } : rune.run
      if (ISOLATE_MODULE.test(run.command)) throw new Error(`${at}: args — an isolate module declares its schema with its own args export`)
      if (isInlineSchema(rune.args)) {
        try { normaliseJsonSchema(rune.args, `rune "${key}" args`) } catch (err) { throw new Error(`${MANIFEST_PATH}: ${err.message}`) }
      } else {
        const args = typeof rune.args === 'string' ? { command: rune.args } : rune.args
        if (typeof args.command !== 'string' || !ARGS_FILE.test(args.command)) {
          throw new Error(`${at}: args.command must be a *.rune.js module exporting args(builder), or a .json schema`)
        }
      }
    }
  }
}

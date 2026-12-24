import fs from 'node:fs/promises'
import path from 'node:path'
import { isInlineSchema, normaliseJsonSchema } from '../rune/native/schema.js'
import { assertPlaceholders, usesEnv } from '../core/placeholders.js'
import { assertSeconds } from '../core/config.js'
import { UTILS_NAMES } from '../core/utils-names.js'

const PLUGIN_JSON_RELATIVE = '.crunes-plugin/plugin.json'

export async function loadPluginJson(pluginDir) {
  const jsonPath = path.join(pluginDir, PLUGIN_JSON_RELATIVE)
  const raw = await fs.readFile(jsonPath, 'utf8')
  const json = JSON.parse(raw)
  validatePluginJson(json, pluginDir)
  return json
}

const ISOLATE_MODULE = /\.rune\.m?js$/i
const ARGS_FILE = /\.(rune\.m?js|json)$/i
const RUNE_BLOCK_KEYS = {
  run: ['command', 'argv', 'permissions', 'output', 'pass', 'timeout'],
  repl: ['command', 'permissions', 'timeout'],
}

const EXTENSION_KEYS = ['name', 'description', 'host', 'sandbox', 'functions']

function validateExtension(extension) {
  const at = 'plugin.json: extension'
  if (!extension || typeof extension !== 'object' || Array.isArray(extension)) throw new Error(`${at} must be an object`)
  const unknown = Object.keys(extension).filter(key => !EXTENSION_KEYS.includes(key))
  if (unknown.length) throw new Error(`${at} has unknown field ${unknown.map(key => `"${key}"`).join(', ')}`)
  const { name, description, functions } = extension
  if (typeof name !== 'string' || !/^[a-z][a-zA-Z0-9]*$/.test(name)) {
    throw new Error(`${at}: name must be what a rune imports from @utils: a small letter, then letters and digits`)
  }
  if (UTILS_NAMES.has(name)) throw new Error(`${at}: "${name}" is a name crunes uses itself — choose another`)
  if (description != null && typeof description !== 'string') throw new Error(`${at}: description must be text`)
  for (const half of ['host', 'sandbox']) {
    const file = extension[half]
    if (half === 'sandbox' && file == null) continue
    const inside = typeof file === 'string' && !path.isAbsolute(file) && !path.normalize(file).startsWith('..')
    if (!inside || !/\.m?js$/.test(file)) throw new Error(`${at}: ${half} must be a .js file in the plugin`)
  }
  const listed = functions && typeof functions === 'object' && !Array.isArray(functions) ? Object.entries(functions) : []
  if (!listed.length || !listed.every(([key, text]) => typeof text === 'string' && text.startsWith(`${key}(`))) {
    throw new Error(`${at}: functions must say how each function is called, such as { "open": "open(title): a notebook" }`)
  }
}

export function validatePluginJson(json, pluginDir = null) {
  if (json.format !== '1') throw new Error(`plugin.json: unsupported format "${json.format}" (expected "1")`)
  if (!json.runes || typeof json.runes !== 'object') throw new Error('plugin.json: "runes" must be an object')
  if (json.extension !== undefined) validateExtension(json.extension)

  for (const [key, rune] of Object.entries(json.runes)) {
    const at = `plugin.json: rune "${key}"`
    if (!rune || typeof rune !== 'object' || Array.isArray(rune)) throw new Error(`${at} must be an object`)
    for (const old of ['path', 'permissions']) {
      if (rune[old] !== undefined) throw new Error(`${at} has "${old}" — a plugin manifest names the module and its grants in the run and repl blocks`)
    }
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
        try { normaliseJsonSchema(rune.args, `rune "${key}" args`) } catch (err) { throw new Error(`plugin.json: ${err.message}`) }
      } else {
        const args = typeof rune.args === 'string' ? { command: rune.args } : rune.args
        if (typeof args.command !== 'string' || !ARGS_FILE.test(args.command)) {
          throw new Error(`${at}: args.command must be a *.rune.js module exporting args(builder), or a .json schema`)
        }
      }
    }
  }
}

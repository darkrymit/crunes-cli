import fs from 'node:fs/promises'
import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import ivm from 'isolated-vm'
import { closestMatch } from '../../cli/argv.js'
import { extensionFile, extensionTrustState, installedExtensions, untrustedExtensionError } from '../../plugin/extension.js'
import { UTILS_NAMES } from '../../core/utils-names.js'
import { pack, unpack } from './extension-bridge.js'
import * as EMBEDDED from './embedded.js'

/** How long the extensions of a rune may take to close what it left open. */
const CLOSE_GRACE_MS = 3_000

const UTILS_IMPORT = /^[ \t]*(?:import|export)\s*\{([^}]*)\}\s*from\s*['"]@utils['"]/gm

/** The names a file imports from `@utils` that crunes does not have itself. */
function extraNames(source) {
  const names = [...source.matchAll(UTILS_IMPORT)].flatMap(([, list]) =>
    list.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '').split(',').map(item => item.trim().split(/\s/)[0]))
  return [...new Set(names)].filter(name => name && !UTILS_NAMES.has(name)).sort()
}

const PACKAGE_OF_PLUGIN = '/plugin.js?crunes-package='
let hooked = false

/**
 * An npm package of a plugin, from the folder crunes installed it in. That is not always the folder of
 * the plugin, where a plain `import` in the host half would look.
 */
async function importPackage(name, { pluginKey, entry }) {
  if (!hooked) {
    hooked = true
    registerHooks({
      resolve(specifier, context, next) {
        const [folder, wanted] = specifier.split(PACKAGE_OF_PLUGIN)
        return wanted ? next(decodeURIComponent(wanted), { ...context, parentURL: `${folder}/plugin.js` }) : next(specifier, context)
      },
    })
  }
  const folder = pathToFileURL(entry.cacheDir ?? entry.path).href
  try {
    return await import(/* @vite-ignore */ folder + PACKAGE_OF_PLUGIN + encodeURIComponent(name))
  } catch (err) {
    if (err.code !== 'ERR_MODULE_NOT_FOUND' || !err.message.includes(`'${name}'`)) throw err
    throw new Error(`The plugin "${pluginKey}" needs the npm package "${name}", which is not installed. List it under "dependencies" in plugin.json, then run: crunes plugin update ${pluginKey}`)
  }
}

/** V8 says which export is missing, in words that do not help the author of a rune. */
export function explainMissingUtil(err) {
  const name = /^The requested module '@utils' does not provide an export named '(.+)'$/.exec(err?.message)?.[1]
  if (!name) return err
  if (name === 'db') {
    return new Error([
      'db is a plugin of its own since crunes 0.15. Add it with:', '',
      '  crunes marketplace add darkrymit/crunes-plugins',
      '  crunes plugin install crunes-plugins@db',
      '  crunes plugin trust db',
    ].join('\n'))
  }
  const meant = closestMatch(name, [...UTILS_NAMES])
  return new Error(`@utils has no "${name}".${meant ? ` Did you mean "${meant}"?` : ''} If it comes from an extension, install the plugin that has it. \`crunes docs utils\` lists what is there.`)
}

/** The extension a rune means by `name`, or null when no installed plugin has it. */
function choose(name, installed, onlySchema) {
  const candidates = installed.filter(extension => extension.name === name)
  const enabled = candidates.filter(extension => extension.enabled)
  if (onlySchema) return enabled[0] ?? candidates[0] ?? null
  if (enabled.length > 1) throw new Error(`"${name}" comes from more than one plugin: ${enabled.map(e => e.pluginKey).join(', ')}. Turn all but one off with: crunes plugin disable <plugin>`)
  if (!enabled.length && candidates.length) {
    const [{ pluginKey }] = candidates
    throw new Error(`"${name}" comes from the plugin "${pluginKey}", which is not turned on here. Turn it on with: crunes plugin enable ${pluginKey}`)
  }
  if (!enabled.length) return null
  const state = extensionTrustState(enabled[0].entry, enabled[0].extension)
  if (state !== 'trusted') throw untrustedExtensionError(enabled[0], state)
  return enabled[0]
}

/**
 * What `@utils` is for each file of a rune: crunes's own module, or, for a file that imports the name
 * of an extension, that module with the extension beside it. Nothing here runs for a rune without one.
 * With `onlySchema` crunes only reads the rune's options: importing an extension that is not turned on
 * or not trusted is fine then, calling it is not.
 */
export function utilsWithExtensions({ isolate, context, utilsMod, configDir, checkPermission, onDispose, onlySchema = false }) {
  const modules = new Map()
  const once = (key, make) => {
    if (!modules.has(key)) modules.set(key, make())
    return modules.get(key)
  }
  const compile = async (filename, source, imports = {}) => {
    const module = await isolate.compileModule(source, { filename })
    await module.instantiate(context, specifier => {
      if (imports[specifier]) return imports[specifier]
      throw new Error(`${filename} imports "${specifier}". The sandbox half of an extension is one file and cannot import anything.`)
    })
    await module.evaluate()
    return module
  }

  const bridge = () => once('bridge', async () => {
    const source = EMBEDDED.extensionBridge || await fs.readFile(new URL('./extension-bridge.js', import.meta.url), 'utf8')
    const module = await compile('crunes:extension-bridge', source)
    const pull = await module.namespace.get('pull', { reference: true })
    const host = createHost({ pull, checkPermission, find: name => used.get(name) })
    onDispose(host.dispose)
    await context.global.set('$__utils_extension', new ivm.Reference(host.call))
    return module
  })

  const used = new Map()
  const extensionModule = found => once(`extension:${found.name}`, async () => {
    used.set(found.name, found)
    const { name, extension, entry } = found
    const imports = { 'crunes:extension-bridge': await bridge() }
    const file = extensionFile(entry.path, extension, 'sandbox')
    if (file) imports['crunes:sandbox-half'] = await compile(file, await fs.readFile(file, 'utf8'))
    return compile(`crunes:extension/${name}`, [
      `import { extend } from 'crunes:extension-bridge'`,
      ...(file ? [`import * as half from 'crunes:sandbox-half'`] : []),
      `export const ${name} = extend(${JSON.stringify(name)}, ${JSON.stringify(Object.keys(extension.functions))}${file ? ', half.default ?? null' : ''})`,
    ].join('\n'), imports)
  })

  return async source => {
    const names = extraNames(source)
    if (!names.length) return utilsMod
    const installed = await once('installed', () => installedExtensions(configDir))
    const found = names.map(name => choose(name, installed, onlySchema)).filter(Boolean)
    if (!found.length) return utilsMod
    return once(`utils:${found.map(({ name }) => name)}`, async () => {
      const imports = { 'crunes:utils': utilsMod }
      for (const extension of found) imports[`crunes:extension/${extension.name}`] = await extensionModule(extension)
      return compile('@utils', [
        `export * from 'crunes:utils'`,
        ...found.map(({ name }) => `export { ${name} } from 'crunes:extension/${name}'`),
      ].join('\n'), imports)
    })
  }
}

/** The crunes side: runs the host halves, checks permissions and keeps what is open. */
function createHost({ pull, checkPermission, find }) {
  class Handle {
    constructor(methods) { this.methods = methods }
  }
  const ending = new AbortController()
  const toolsFor = found => ({
    /** An open connection: the rune gets its functions, and crunes calls `close` when the rune forgets. */
    handle: methods => new Handle(methods),
    /** Aborted when the rune ends. */
    signal: ending.signal,
    /** Import an npm package the plugin lists under `dependencies`. */
    import: name => importPackage(name, found),
  })
  const open = new Map()
  const tables = new Map()
  let lastId = 0

  async function load(name) {
    const found = find(name)
    if (!found) throw new Error(`This rune does not import an extension "${name}".`)
    const { entry, extension } = found
    // Again, because args() of a rune may call an extension while crunes only reads the rune's options.
    const state = extensionTrustState(entry, extension)
    if (state !== 'trusted') throw untrustedExtensionError(found, state)
    const { default: hostHalf } = await import(/* @vite-ignore */ pathToFileURL(extensionFile(entry.path, extension, 'host')).href)
    if (typeof hostHalf !== 'function') throw new Error(`The host half of the extension "${name}" must export a function as default.`)
    const table = await hostHalf(toolsFor(found))
    for (const [fn, { permission, run } = {}] of Object.entries(table)) {
      if (typeof run !== 'function' || !['string', 'function'].includes(typeof permission)) {
        throw new Error(`"${fn}" of the extension "${name}" needs a permission and a run function.`)
      }
    }
    return table
  }

  const functionOf = async (name, fn) => {
    if (!tables.has(name)) tables.set(name, load(name))
    const table = await tables.get(name)
    if (!Object.hasOwn(table, fn)) throw new Error(`The extension "${name}" has no function "${fn}".`)
    return table[fn]
  }

  function check(name, { permission }, args) {
    const asked = typeof permission === 'function' ? permission(...args) : permission
    const [, capability, value] = /^([^:]+):(.+)$/s.exec(asked) ?? []
    if (!capability?.startsWith(`${name}.`)) {
      throw new Error(`The extension "${name}" must name a permission that starts with "${name}.", such as "${name}.open:value". It asked for "${asked}".`)
    }
    checkPermission(capability, value)
  }

  /** Keep something open for the rune; what opens after the rune has ended is closed right away. */
  async function keep(methods) {
    if (ending.signal.aborted) {
      await methods.close?.()
      throw new Error('The rune has ended.')
    }
    open.set(++lastId, methods)
    return lastId
  }

  async function answer(name, value) {
    const packed = pack(value, v => {
      if (v instanceof Handle) return { methods: Object.keys(v.methods), opens: v.methods }
      if (!(v instanceof ReadableStream)) return null
      const reader = v.getReader()
      return { opens: { read: () => reader.read(), close: () => reader.cancel() } }
    }, what => `The extension "${name}" returned ${what}, which a rune cannot receive. It can return text, numbers, dates, bytes, lists, plain objects, streams and handles.`)
    const marks = []
    for (const { opens, methods, path } of packed.marks) {
      const id = await keep(opens)
      marks.push(methods ? { handle: id, methods, path } : { stream: id, path })
    }
    return { data: packed.data, marks }
  }

  const copied = { arguments: { copy: true }, result: { promise: true, copy: true } }
  const streamFromRune = ({ stream }) => new ReadableStream({
    async pull(controller) {
      const piece = await pull.apply(undefined, [stream, false], copied)
      if (piece.done) controller.close()
      else controller.enqueue(piece.data)
    },
    cancel: () => pull.apply(undefined, [stream, true], copied).catch(() => {}),
  }, { highWaterMark: 0 })

  async function run(name, id, fn, args) {
    if (id === 0) {
      const found = await functionOf(name, fn)
      check(name, found, args)
      return found.run(...args)
    }
    const methods = open.get(id)
    if (fn === 'close') {
      open.delete(id)
      return methods?.close?.()
    }
    if (!methods) throw new Error(`This connection of the extension "${name}" is closed.`)
    if (!Object.hasOwn(methods, fn)) throw new Error(`This connection of the extension "${name}" has no function "${fn}".`)
    return methods[fn](...args)
  }

  return {
    async call(name, id, fn, data, marks) {
      try {
        return await answer(name, await run(name, id, fn, unpack({ data, marks }, streamFromRune)))
      } catch (err) {
        // An error loses its name and code on its way into the sandbox, so they travel as data.
        const { name: type = 'Error', message = String(err), code } = err ?? {}
        return { error: { name: String(type), message: String(message), ...(['string', 'number'].includes(typeof code) && { code }) } }
      }
    },
    async dispose() {
      ending.abort()
      const closing = (async () => {
        for (const [id, methods] of [...open].reverse()) {
          open.delete(id)
          // The rune is over: there is nobody left to tell.
          try { await methods.close?.() } catch { /* closed as far as it goes */ }
        }
      })()
      let timer
      await Promise.race([closing, new Promise(resolve => { timer = setTimeout(resolve, CLOSE_GRACE_MS) })])
      clearTimeout(timer)
    },
  }
}

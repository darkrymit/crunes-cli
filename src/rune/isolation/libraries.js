import fs from 'node:fs/promises'
import { registerHooks } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import ivm from 'isolated-vm'
import { enabledKeys, loadConfig } from '../../core/config.js'
import { neededLibraries, shortName } from '../../package/kinds.js'
import { loadManifest } from '../../package/manifest.js'
import { loadRegistry } from '../../package/registry.js'
import { assertTrusted } from '../../package/trust.js'
import { pack, unpack } from './native-bridge.js'
import * as EMBEDDED from './embedded.js'

/** How long the libraries of a rune may take to close what it left open. */
const CLOSE_GRACE_MS = 3_000

const PACKAGE_OF_LIBRARY = '/library.js?crunes-package='
let hooked = false

/**
 * An npm package of a library, from the folder crunes installed it in. That is not always the folder of
 * the library, where a plain `import` in the native half would look.
 */
async function importPackage(name, { key, entry }) {
  if (!hooked) {
    hooked = true
    registerHooks({
      resolve(specifier, context, next) {
        const [folder, wanted] = specifier.split(PACKAGE_OF_LIBRARY)
        return wanted ? next(decodeURIComponent(wanted), { ...context, parentURL: `${folder}/library.js` }) : next(specifier, context)
      },
    })
  }
  const folder = pathToFileURL(entry.cacheDir ?? entry.path).href
  try {
    return await import(/* @vite-ignore */ folder + PACKAGE_OF_LIBRARY + encodeURIComponent(name))
  } catch (err) {
    if (err.code !== 'ERR_MODULE_NOT_FOUND' || !err.message.includes(`'${name}'`)) throw err
    throw new Error(`The library "${key}" needs the npm package "${name}", which is not installed. List it under "dependencies" in .crunes-package/manifest.json, then run: crunes library update ${key}`)
  }
}

/**
 * The full name of the library a file means by `@lib/<name>`. A package may use those its .crunes-package/manifest.json
 * lists, `declared`; a rune of a project those its config turns on.
 */
async function findLibrary(name, { declared, configDir, onlySchema }) {
  const { libraries } = await loadRegistry()
  if (declared) {
    const key = declared.find(wanted => shortName(wanted) === name)
    if (!key) throw new Error(`"@lib/${name}" is not listed under "libraries" in the .crunes-package/manifest.json of this package.`)
    if (!libraries[key]) throw new Error(`The library "${key}" is not installed. Install it with: crunes library install ${key}`)
    return { key, entry: libraries[key] }
  }
  const installed = Object.keys(libraries).filter(key => shortName(key) === name)
  if (!installed.length) {
    // Loaded here only: it brings the code for downloads, which would slow every rune down.
    const { marketplacesOffering } = await import('../../marketplace/marketplace.js')
    const from = await marketplacesOffering('library', name)
    throw new Error(`The library "${name}" is not installed. ` + (from.length
      ? `Install it with: crunes library install ${from[0]}@${name}`
      : 'No marketplace you added offers it. See: crunes marketplace list'))
  }
  const enabled = enabledKeys(loadConfig(configDir), 'libraries').filter(key => installed.includes(key))
  if (enabled.length > 1) throw new Error(`"@lib/${name}" may mean ${enabled.join(' or ')}. Turn all but one off with: crunes library disable <library>`)
  if (!enabled.length && !onlySchema) throw new Error(`The library "${installed[0]}" is not turned on here. Turn it on with: crunes library enable ${installed[0]}`)
  const key = enabled[0] ?? installed[0]
  return { key, entry: libraries[key] }
}

/**
 * The libraries of one rune. Each is a module of its own in the rune's sandbox, with its own files and
 * npm packages; what needs Node is behind `@native`, which only the library itself can import.
 *
 * `declared` lists the libraries a plugin names; null means the config decides. With `onlySchema`
 * crunes only reads the rune's options: importing a library that is not turned on or not trusted is
 * fine then, but its native half does not run.
 */
export function createLibraries({ isolate, context, utilsMod, configDir, declared = null, checkPermission, onDispose, onlySchema = false, createResolver }) {
  const once = memo => async (key, make) => {
    if (!memo.has(key)) memo.set(key, make())
    return memo.get(key)
  }
  const modules = once(new Map())
  const used = new Map()

  const compile = async (filename, source, imports = {}) => {
    const module = await isolate.compileModule(source, { filename })
    await module.instantiate(context, specifier => imports[specifier])
    await module.evaluate()
    return module
  }

  const bridge = () => modules('bridge', async () => {
    const source = EMBEDDED.nativeBridge || await fs.readFile(new URL('./native-bridge.js', import.meta.url), 'utf8')
    const module = await compile('crunes:native-bridge', source)
    const pull = await module.namespace.get('pull', { reference: true })
    const host = createHost({ pull, checkPermission, find: key => used.get(key) })
    onDispose(host.dispose)
    await context.global.set('$__utils_native', new ivm.Reference(host.call))
    return module
  })

  const nativeHalf = async key => compile(`crunes:native/${key}`, `import { nativeOf } from 'crunes:native-bridge'\nexport default nativeOf(${JSON.stringify(key)})`, { 'crunes:native-bridge': await bridge() })

  /** The module of a library, and what resolves the imports of its files. */
  const library = ({ key, entry }) => modules(key, async () => {
    const manifest = await loadManifest(entry.path, 'library')
    if (!onlySchema) assertTrusted({ kind: 'library', key, entry, manifest, what: `The library "${key}"` })
    const dependencies = manifest.dependencies ?? {}
    const own = createResolver({
      dir: entry.path,
      nodeModules: path.join(entry.cacheDir ?? entry.path, 'node_modules'),
      dependencies,
      allow: Object.keys(dependencies).map(name => `module:${name}`),
      virtualModules: new Map([['@utils', utilsMod], ...(manifest.native ? [['@native', await nativeHalf(key)]] : [])]),
      libraries: scoped(neededLibraries(key, manifest)),
    })
    used.set(key, { key, entry, manifest, resolver: own })
    return own.compileFile(path.join(entry.path, manifest.main))
  })

  const scoped = names => ({
    load: async name => library(await findLibrary(name, { declared: names, configDir, onlySchema })),
    /** What resolves the imports of a file that belongs to a library; undefined for the rune's own files. */
    resolverOf: referrer => [...used.values()].find(({ resolver }) => resolver.knows(referrer))?.resolver.resolve,
  })
  return scoped(declared)
}

/** The crunes side: runs the native halves, checks permissions and keeps what is open. */
function createHost({ pull, checkPermission, find }) {
  const used = key => {
    const found = find(key)
    if (!found?.manifest.native) throw new Error(`This rune uses no library "${key}" with a native half.`)
    return found
  }
  class Handle {
    constructor(methods) { this.methods = methods }
  }
  const ending = new AbortController()
  const toolsFor = found => ({
    /** An open connection: the rune gets its functions, and crunes calls `close` when the rune forgets. */
    handle: methods => new Handle(methods),
    /** Aborted when the rune ends. */
    signal: ending.signal,
    /** Import an npm package the library lists under `dependencies`. */
    import: name => importPackage(name, found),
  })
  const open = new Map()
  const tables = new Map()
  let lastId = 0

  async function load(key) {
    const found = used(key)
    const { entry, manifest } = found
    // Again, because args() of a rune may call a library while crunes only reads the rune's options.
    assertTrusted({ kind: 'library', key, entry, manifest, what: `The library "${key}"` })
    const { default: nativeHalf } = await import(/* @vite-ignore */ pathToFileURL(path.join(entry.path, manifest.native)).href)
    if (typeof nativeHalf !== 'function') throw new Error(`The native half of the library "${key}" must export a function as default.`)
    const table = await nativeHalf(toolsFor(found))
    for (const [fn, { permission, run } = {}] of Object.entries(table)) {
      if (typeof run !== 'function' || !['string', 'function'].includes(typeof permission)) {
        throw new Error(`"${fn}" in the native half of "${key}" needs a permission and a run function.`)
      }
    }
    return table
  }

  const functionOf = async (key, fn) => {
    if (!tables.has(key)) tables.set(key, load(key))
    const table = await tables.get(key)
    if (!Object.hasOwn(table, fn)) throw new Error(`The native half of the library "${key}" has no function "${fn}".`)
    return table[fn]
  }

  function check(key, { permission }, args) {
    const asked = typeof permission === 'function' ? permission(...args) : permission
    const [, capability, value] = /^([^:]+):(.+)$/s.exec(asked) ?? []
    const name = shortName(key)
    if (!capability?.startsWith(`${name}.`)) {
      throw new Error(`The library "${key}" must name a permission that starts with "${name}.", such as "${name}.open:value". It asked for "${asked}".`)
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

  async function answer(key, value) {
    const packed = pack(value, v => {
      if (v instanceof Handle) return { methods: Object.keys(v.methods), opens: v.methods }
      if (!(v instanceof ReadableStream)) return null
      const reader = v.getReader()
      return { opens: { read: () => reader.read(), close: () => reader.cancel() } }
    }, what => `The library "${key}" returned ${what}, which a rune cannot receive. It can return text, numbers, dates, bytes, lists, plain objects, streams and handles.`)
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

  async function run(key, id, fn, args) {
    if (id === 0) {
      const found = await functionOf(key, fn)
      check(key, found, args)
      return found.run(...args)
    }
    const methods = open.get(id)
    if (fn === 'close') {
      open.delete(id)
      return methods?.close?.()
    }
    if (!methods) throw new Error(`This connection of the library "${key}" is closed.`)
    if (!Object.hasOwn(methods, fn)) throw new Error(`This connection of the library "${key}" has no function "${fn}".`)
    return methods[fn](...args)
  }

  return {
    async call(key, id, fn, data, marks) {
      try {
        return await answer(key, await run(key, id, fn, unpack({ data, marks }, streamFromRune)))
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

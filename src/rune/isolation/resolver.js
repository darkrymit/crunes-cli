import fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { isBuiltin } from 'node:module'
import path from 'node:path'
import ivm from 'isolated-vm'
import { DENY_BUILTINS } from './builtins.js'
import { isGlobMatch } from '../../shared/match.js'

const packageNameOf = specifier => specifier.split('/', specifier.startsWith('@') ? 2 : 1).join('/')

/** Why esbuild could not bundle a package, in one line. */
function bundleFailure(specifier, errors) {
  const missing = [...new Set(errors.map(({ text }) => /^Could not resolve "(.+?)"/.exec(text)?.[1]).filter(Boolean))]
  const nodeModules = [...new Set(missing.filter(isBuiltin).map(name => name.replace(/^node:/, '')))]
  if (nodeModules.length) {
    const named = nodeModules.slice(0, 3).map(name => `"${name}"`).join(', ') + (nodeModules.length > 3 ? ` and ${nodeModules.length - 3} more` : '')
    return new Error(`"${specifier}" cannot run in a sandboxed rune: it needs Node's own ${named}. Use a script rune instead.`)
  }
  if (missing.includes(specifier)) {
    const name = packageNameOf(specifier)
    return new Error(name === specifier ? `"${specifier}" has no file to import.` : `"${specifier}" is not a part of "${name}" that can be imported.`)
  }
  if (missing.length) return new Error(`"${specifier}" cannot be loaded: it needs "${missing[0]}", which is not installed.`)
  const [{ text, location }] = errors
  return new Error(`"${specifier}" cannot be loaded: ${text}${location ? ` (${location.file}:${location.line})` : ''}`)
}

/**
 * One module with everything the package needs. The version for browsers is taken when a package has
 * one: it relies on web standards, which the sandbox has, and not on Node.
 */
export async function bundleNpmPackage(specifier, nodeModulesDir) {
  const { build } = await import('esbuild')
  const fromNodeModules = {
    name: 'from-node-modules',
    setup(build) {
      // Only for the start: a filter that matches every import inside a package makes a large one seconds slower.
      build.onResolve({ filter: /^crunes:package$/ }, () =>
        build.resolve(specifier, { kind: 'import-statement', resolveDir: path.dirname(nodeModulesDir) }))
    },
  }
  let result
  try {
    result = await build({
      entryPoints: ['crunes:package'],
      plugins: [fromNodeModules],
      bundle: true,
      format: 'esm',
      platform: 'browser',
      write: false,
      outdir: 'out',
      metafile: true,
      logLevel: 'silent',
    })
  } catch (err) {
    throw err.errors?.length ? bundleFailure(specifier, err.errors) : err
  }

  const bundleText = result.outputFiles.find(file => file.path.endsWith('.js')).text
  const { exports: exportedNames, entryPoint } = Object.values(result.metafile.outputs).find(output => output.entryPoint)
  const entryPath = path.resolve(entryPoint)

  // ESM package — esbuild already emitted correct named exports
  if (result.metafile.inputs[entryPoint].format !== 'cjs') return { bundleText, namedKeys: exportedNames, entryPath }

  // CJS package — only 'default' in metafile. Probe in throwaway isolate to get keys.
  const wrapperMatch = [...bundleText.matchAll(/var (require_\w+) = __commonJS/g)].pop()
  if (!wrapperMatch) return { bundleText, namedKeys: [], entryPath }

  const wrapperName = wrapperMatch[1]
  const probeText = bundleText + `\nconst __k = JSON.stringify(Object.keys(${wrapperName}()));\nexport { __k };`

  let namedKeys = []
  const probeIso = new ivm.Isolate({ memoryLimit: 32 })
  try {
    const probeCtx = await probeIso.createContext()
    const probeMod = await probeIso.compileModule(probeText, { filename: 'probe.js' })
    await probeMod.instantiate(probeCtx, () => { throw new Error('unexpected import') })
    await probeMod.evaluate()
    namedKeys = JSON.parse(await probeMod.namespace.get('__k', { copy: true })).filter(key => key !== 'default')
  } catch { /* probe failed — fall back to default-only */ } finally {
    probeIso.dispose()
  }

  // Under names of their own: an export called parseInt would hide the real one from the package.
  const local = i => `__crunes_export_${i}`
  const finalText = bundleText
    + `\nconst { ${namedKeys.map((key, i) => `${JSON.stringify(key)}: ${local(i)}`).join(', ')} } = ${wrapperName}();`
    + `\nexport { ${namedKeys.map((key, i) => `${local(i)} as ${JSON.stringify(key)}`).join(', ')} };\n`
  return { bundleText: finalText, namedKeys, entryPath }
}

/**
 * Create an ESM module resolver for use inside an isolated-vm isolate.
 *
 * Priority order (first match wins):
 *   0. A file of a library          → that library's own resolver; `@lib/<name>` → the library
 *   1. Relative / absolute path    → plugin's own files
 *   2. effectiveAllow ∩ pluginDeps → declared npm dep from plugin node_modules
 *   3. DENY_BUILTINS ∪ effectiveDeny → PermissionError with message
 *   4. Zero-trust default          → PermissionError
 */
export function createModuleResolver(isolate, pluginDir, pluginNodeModules, pluginDeps, effectiveAllow, effectiveDeny, projectDir = null, pluginRootDir = null, virtualModules = new Map(), libraries = null) {
  const hasWildcardAllow = (effectiveAllow ?? []).some(p => p === '*' || p === '*:*')
  const hasWildcardDeny  = (effectiveDeny ?? []).some(p => p === '*' || p === '*:*')

  // Cache compiled modules to avoid re-compiling within one isolate lifetime
  const cache = new Map()
  // isolated-vm Module objects expose no .filename property — track it ourselves
  const moduleFilenames = new Map()

  // Keyed by resolved path, never by specifier: the same file reached as
  // "@project/src/x.js" and as "./src/x.js" must be one module with one copy
  // of its module-level state, as it would be in Node.
  async function compileFile(absPath) {
    if (cache.has(absPath)) return cache.get(absPath)
    const source = await fs.readFile(absPath, 'utf8')
    const mod = await isolate.compileModule(source, { filename: absPath })
    cache.set(absPath, mod)
    moduleFilenames.set(mod, absPath)
    return mod
  }

  async function compileNpmPackage(specifier) {
    if (cache.has(specifier)) return cache.get(specifier)
    const { bundleText, entryPath } = await bundleNpmPackage(specifier, pluginNodeModules)
    const mod = await isolate.compileModule(bundleText, { filename: entryPath })
    cache.set(specifier, mod)
    moduleFilenames.set(mod, entryPath)
    return mod
  }

  function registerModule(mod, filename) {
    moduleFilenames.set(mod, filename)
  }

  async function moduleResolver(specifier, referrer) {
    const ofLibrary = !moduleFilenames.has(referrer) && libraries?.resolverOf(referrer)
    if (ofLibrary) return ofLibrary(specifier, referrer)
    if (libraries && specifier.startsWith('@lib/')) return libraries.load(specifier.slice('@lib/'.length))

    // Step 0 — virtual modules: pre-compiled modules registered by the host
    if (virtualModules.has(specifier)) return virtualModules.get(specifier)

    if (specifier === '@native') throw new Error("'@native' is not available here: only a library with a native half can import it.")

    // Step 0 — @plugin/ prefix: plugin runes only; resolves to pluginRootDir/<path>
    if (specifier.startsWith('@plugin/')) {
      if (!pluginRootDir) {
        throw new Error(`PermissionError: '@plugin/' imports are only available in plugin runes`)
      }
      const relPath = specifier.slice('@plugin/'.length)
      const absPath = path.resolve(pluginRootDir, relPath)
      const rel = path.relative(pluginRootDir, absPath)
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        throw new Error(`PermissionError: '@plugin/' path '${specifier}' escapes plugin root`)
      }
      return compileFile(absPath)
    }

    // Step 1 — @project/ prefix: import from project root
    if (specifier.startsWith('@project/')) {
      if (!projectDir) {
        throw new Error(`PermissionError: '@project/' imports require a project context`)
      }
      const relPath = specifier.slice('@project/'.length)
      const absPath = path.resolve(projectDir, relPath)
      const rel = path.relative(projectDir, absPath)
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        throw new Error(`PermissionError: '@project/' path '${specifier}' escapes project root`)
      }
      const normalizedRel = './' + rel.replace(/\\/g, '/')
      const token = `fs.read:${normalizedRel}`
      const allowed = hasWildcardAllow || isGlobMatch(token, effectiveAllow)
      const denied = hasWildcardDeny || (effectiveDeny.length > 0 && isGlobMatch(token, effectiveDeny))
      if (!allowed || denied) {
        throw new Error(`PermissionError: '${specifier}' — add 'fs.read:${normalizedRel}' to allow list.`)
      }
      return compileFile(absPath)
    }

    // Step 1 — relative or absolute path: confined to sandbox boundary
    if (specifier.startsWith('.') || specifier.startsWith('/')) {
      const referrerFile = referrer ? moduleFilenames.get(referrer) : undefined
      const baseDir = referrerFile ? path.dirname(referrerFile) : pluginDir
      const absPath = path.resolve(baseDir, specifier)

      if (pluginRootDir) {
        const rel = path.relative(pluginRootDir, absPath)
        if (rel.startsWith('..') || path.isAbsolute(rel)) {
          throw new Error(`PermissionError: import '${specifier}' escapes plugin root`)
        }
      } else if (projectDir) {
        const rel = path.relative(projectDir, absPath)
        if (rel.startsWith('..') || path.isAbsolute(rel)) {
          throw new Error(`PermissionError: import '${specifier}' escapes project directory`)
        }
        const normalizedRel = './' + rel.replace(/\\/g, '/')
        const token = `fs.read:${normalizedRel}`
        const allowed = hasWildcardAllow || isGlobMatch(token, effectiveAllow)
        const denied = hasWildcardDeny || (effectiveDeny.length > 0 && isGlobMatch(token, effectiveDeny))
        if (!allowed || denied) {
          throw new Error(`PermissionError: '${specifier}' — add 'fs.read:${normalizedRel}' to allow list.`)
        }
      } else {
        throw new Error(`PermissionError: relative import '${specifier}' — no sandbox boundary available`)
      }

      return compileFile(absPath)
    }



    // Step 3 — declared npm dep: must be in effectiveAllow; if pluginDeps is non-null, must also be declared there
    // A rule for a package covers its parts: "module:date-fns" also stands for "date-fns/format".
    const packageName = packageNameOf(specifier)
    const matches = rules => rules.length > 0 && [specifier, packageName].some(name => isGlobMatch(`module:${name}`, rules))
    const isAllowed = hasWildcardAllow || matches(effectiveAllow)
    const isModuleDenied = hasWildcardDeny || matches(effectiveDeny)
    const isDeclared = pluginDeps === null || Object.prototype.hasOwnProperty.call(pluginDeps, packageName)
    const isInstalled = existsSync(path.join(pluginNodeModules, packageName))
    if (isAllowed && !isModuleDenied && isDeclared) {
      if (isInstalled) return compileNpmPackage(specifier)
      if (!isBuiltin(specifier)) {
        const rel = projectDir ? path.relative(projectDir, pluginNodeModules) : '..'
        throw new Error(`"${packageName}" is not installed. Looked in ${rel.startsWith('..') || path.isAbsolute(rel) ? pluginNodeModules : rel.replace(/\\/g, '/')}.`)
      }
    }

    // Step 4 — deny list (last guard — provides actionable messages for known dangerous modules)
    const builtinMsg = DENY_BUILTINS.get(specifier) ?? (isBuiltin(specifier) && !isInstalled && "Blocked — Node's own modules are not available in a sandboxed rune. Use @utils, or a script rune.")
    if (builtinMsg) {
      throw new Error(`PermissionError: '${specifier}' — ${builtinMsg}`)
    }
    if (isModuleDenied) {
      throw new Error(`PermissionError: '${specifier}' is explicitly denied.`)
    }

    // Step 5 — zero-trust default
    throw new Error(
      `PermissionError: '${specifier}' is not available.\n` +
      `Add "module:${packageName}" to allow in permissions and "${packageName}" to dependencies.`
    )
  }

  return { resolve: moduleResolver, register: registerModule, compileFile, knows: module => moduleFilenames.has(module) }
}

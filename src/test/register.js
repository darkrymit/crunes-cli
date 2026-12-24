import { registerHooks } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

let installed = false
let roots = { projectRoot: null, pluginRoot: null }

export function setCrunesTestRoots({ projectRoot, pluginRoot } = {}) {
  if (projectRoot !== undefined) roots.projectRoot = projectRoot ? path.resolve(projectRoot) : null
  if (pluginRoot !== undefined) roots.pluginRoot = pluginRoot ? path.resolve(pluginRoot) : null
}

/**
 * A mocked library as a module. What it exports has to be known when a rune is imported, so the mock
 * comes first; each function then asks for the mock of the test that is running.
 */
function libraryModule(name) {
  const mock = globalThis.__CRUNES_TEST_LIBRARIES__?.[name]
  if (!mock) {
    throw new Error(`Mock @lib/${name} before importing the rune: setupCrunesTest({ libraries: { ${JSON.stringify(name)}: { … } } }), then await import('…')`)
  }
  const exported = Object.keys(mock).map((key, i) => [
    `const v${i} = current(${JSON.stringify(key)})`,
    `export { v${i} as ${JSON.stringify(key)} }`,
  ].join('\n'))
  return [
    `const mock = () => globalThis.__CRUNES_TEST_LIBRARIES__?.[${JSON.stringify(name)}] ?? {}`,
    `const current = key => ['object', 'function'].includes(typeof mock()[key]) && mock()[key] !== null`,
    `  ? new Proxy(function () {}, { get: (_, k) => mock()[key][k], apply: (_, self, args) => mock()[key](...args) })`,
    `  : mock()[key]`,
    ...exported,
  ].join('\n')
}

export function installCrunesTestHooks({ projectRoot, pluginRoot } = {}) {
  setCrunesTestRoots({ projectRoot, pluginRoot })
  if (installed) return
  installed = true

  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === '@utils') {
        return { shortCircuit: true, url: 'crunes-test:@utils' }
      }
      if (specifier.startsWith('@lib/')) {
        return { shortCircuit: true, url: `crunes-test:${specifier}` }
      }
      if (roots.pluginRoot && specifier.startsWith('@plugin/')) {
        const target = path.resolve(roots.pluginRoot, specifier.slice('@plugin/'.length))
        return { shortCircuit: true, url: pathToFileURL(target).href }
      }
      if (roots.projectRoot && specifier.startsWith('@project/')) {
        const target = path.resolve(roots.projectRoot, specifier.slice('@project/'.length))
        return { shortCircuit: true, url: pathToFileURL(target).href }
      }
      return nextResolve(specifier, context)
    },
    load(url, context, nextLoad) {
      if (url === 'crunes-test:@utils') {
        return {
          shortCircuit: true,
          format: 'module',
          source: [
            `const get = ns => {`,
            `  const u = globalThis.__CRUNES_TEST_UTILS__`,
            `  if (!u) throw new Error('Call setupCrunesTest() before invoking @utils')`,
            `  return u[ns]`,
            `}`,
            `const proxy = ns => new Proxy({}, { get: (_, k) => get(ns)[k] })`,
            `export const fs = proxy('fs')`,
            `export const shell = proxy('shell')`,
            `export const section = proxy('section')`,
            `export const rune = proxy('rune')`,
            `export const json = proxy('json')`,
            `export const yaml = proxy('yaml')`,
            `export const xml = proxy('xml')`,
            `export const csv = proxy('csv')`,
            `export const http = proxy('http')`,
            `export const env = proxy('env')`,
            `export const vars = proxy('vars')`,
            `export const os = proxy('os')`,
            `export const stdin = proxy('stdin')`,
            `export const archive = proxy('archive')`,
            `export const cache = proxy('cache')`,
            `export const sqlite = proxy('sqlite')`,
            `export const crypt = proxy('crypt')`,
            `export const codec = proxy('codec')`,
            `export const ws = proxy('ws')`,
            `export const time = proxy('time')`,
            `export const notify = proxy('notify')`,
            `export const md = proxy('md')`,
            `export const tree = proxy('tree')`,
          ].join('\n'),
        }
      }
      if (url.startsWith('crunes-test:@lib/')) {
        const name = url.slice('crunes-test:@lib/'.length)
        return { shortCircuit: true, format: 'module', source: libraryModule(name) }
      }
      return nextLoad(url, context)
    },
  })
}

// Auto-install when loaded via `node --import @darkrymit/crunes-cli/test/register`
installCrunesTestHooks()

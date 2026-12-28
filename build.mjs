import * as esbuild from 'esbuild'
import { chmodSync, copyFileSync, cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { buildKnowledge } from './src/docs/build-knowledge.js'
import { buildCrunesTypes } from './src/types/build-types.js'
import { CAPABILITIES } from './src/rune/permissions/grant-advice.js'

const inputs = new Set()
const recordInputs = result => { for (const file of Object.keys(result.metafile.inputs)) inputs.add(file) }

// Plugin: intercepts `import * as EMBEDDED from './embedded.js'` in runner.js
// and returns the bootstrap source strings in memory — no file written to disk.
const embedIsolateSourcesPlugin = {
  name: 'embed-isolate-sources',
  setup(build) {
    build.onResolve({ filter: /\/embedded\.js$/ }, (args) => ({
      path: args.path,
      namespace: 'embed-isolate-sources',
    }))

    build.onLoad({ filter: /.*/, namespace: 'embed-isolate-sources' }, async () => {
      const [mdSrc, treeSrc, consoleSrc, nativeBridgeSrc] = await Promise.all([
        readFile('./src/rune/api/md.js', 'utf8'),
        readFile('./src/rune/api/tree.js', 'utf8'),
        readFile('./src/rune/isolation/console-bootstrap.js', 'utf8'),
        readFile('./src/rune/isolation/native-bridge.js', 'utf8'),
      ])

      const utilsBundle = await esbuild.build({
        entryPoints: ['./src/rune/isolation/utils-bootstrap.js'],
        bundle: true,
        write: false,
        format: 'esm',
        target: 'esnext',
        external: ['crunes:md', 'crunes:tree'],
        metafile: true,
      })
      recordInputs(utilsBundle)
      const utilsSrc = utilsBundle.outputFiles[0].text

      return {
        contents: [
          `export const md      = ${JSON.stringify(mdSrc)}`,
          `export const tree    = ${JSON.stringify(treeSrc)}`,
          `export const utils   = ${JSON.stringify(utilsSrc)}`,
          `export const console = ${JSON.stringify(consoleSrc)}`,
          `export const nativeBridge = ${JSON.stringify(nativeBridgeSrc)}`,
        ].join('\n'),
        loader: 'js',
      }
    })
  },
}

// src/rune/api/*.js lazy-load heavy libraries through a local `require` made with createRequire,
// which esbuild does not follow. Each such library is built into a file of its own, dist/vendor/,
// so a rune that never uses it does not pay for reading it. The `#vendor/*` entry in package.json's
// `imports` finds those files from any chunk.
const CREATE_REQUIRE_LINE = /^const require = createRequire\(import\.meta\.url\)\r?$/m
const LAZY_REQUIRE = /\brequire\('([^']+)'\)/g
const API_DIR = './src/rune/api'
const vendorName = spec => spec.replace(/[^a-z0-9]+/gi, '-')

const vendorLazyRequiresPlugin = {
  name: 'vendor-lazy-requires',
  setup(build) {
    build.onLoad({ filter: /[\\/]src[\\/]rune[\\/]api[\\/][^\\/]+\.js$/ }, async (args) => {
      const source = await readFile(args.path, 'utf8')
      if (!CREATE_REQUIRE_LINE.test(source)) return undefined
      return { contents: source.replace(LAZY_REQUIRE, (_, spec) => `require('#vendor/${vendorName(spec)}')`), loader: 'js' }
    })
  },
}

const lazyLibraries = new Set()
for (const file of await readdir(API_DIR)) {
  if (!file.endsWith('.js')) continue
  const source = await readFile(`${API_DIR}/${file}`, 'utf8')
  if (CREATE_REQUIRE_LINE.test(source)) for (const [, spec] of source.matchAll(LAZY_REQUIRE)) lazyLibraries.add(spec)
}

for (const dir of ['dist/chunks', 'dist/vendor', 'dist/knowledge', 'dist/types', 'src/docs/generated/knowledge']) {
  try { rmSync(dir, { recursive: true, force: true }) } catch {}
}

// Editor .d.ts types shipped in the npm package and synced by `crunes types`.
mkdirSync('dist/types/test', { recursive: true })
writeFileSync('dist/types/crunes.d.ts', buildCrunesTypes(process.cwd()))
copyFileSync('src/test/index.d.ts', 'dist/types/test/index.d.ts')
copyFileSync('src/test/register.d.ts', 'dist/types/test/register.d.ts')

// The knowledge base behind `crunes docs`. The copy in src/ is for running from a checkout.
const { files, api } = buildKnowledge({ capabilities: CAPABILITIES })
for (const [file, text] of Object.entries({ ...files, 'api.json': JSON.stringify(api) })) {
  const to = path.join('src/docs/generated/knowledge', file)
  mkdirSync(path.dirname(to), { recursive: true })
  writeFileSync(to, text)
}
cpSync('src/docs/generated/knowledge', 'dist/knowledge', { recursive: true })

recordInputs(await esbuild.build({
  entryPoints: Object.fromEntries([...lazyLibraries].map(spec => [vendorName(spec), spec])),
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outdir: 'dist/vendor',
  outExtension: { '.js': '.cjs' },
  external: ['@aws-sdk/client-s3'],
  metafile: true,
}))

// One CommonJS file: esbuild then runs each module, and loads each Node module, on first use. As
// ES modules split in chunks, finding some 40 files and preparing Node's http module took a third
// of a small rune's time.
recordInputs(await esbuild.build({
  entryPoints: ['src/cli/cli.js'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: 'dist/crunes.cjs',
  external: ['isolated-vm', 'esbuild', 'comment-json', '@earendil-works/pi-tui'],
  define: { 'import.meta.url': '__fileUrl' },
  banner: { js: 'const __fileUrl = require("node:url").pathToFileURL(__filename).href' },
  plugins: [embedIsolateSourcesPlugin, vendorLazyRequiresPlugin],
  metafile: true,
}))
copyFileSync('src/cli/launcher.js', 'dist/cli.js')

recordInputs(await esbuild.build({
  entryPoints: {
    'test/index': 'src/test/index.js',
    'test/register': 'src/test/register.js',
  },
  bundle: true,
  platform: 'node',
  format: 'esm',
  outdir: 'dist',
  splitting: true,
  chunkNames: 'chunks/[name]-[hash]',
  external: ['isolated-vm', '@aws-sdk/client-s3', 'esbuild', 'comment-json', '@earendil-works/pi-tui'],
  inject: ['./require-shim.js'],
  plugins: [vendorLazyRequiresPlugin],
  metafile: true,
}))

// What was bundled, for scripts/audit-bundled.mjs.
const packages = new Set()
for (const file of inputs) {
  const folder = file.match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+/)
  if (folder) packages.add(folder[0])
}
mkdirSync('node_modules/.cache/crunes', { recursive: true })
writeFileSync('node_modules/.cache/crunes/bundled-packages.json', JSON.stringify([...packages].sort(), null, 2) + '\n')

// Make executable on Unix/macOS
try { chmodSync('dist/cli.js', 0o755) } catch {}

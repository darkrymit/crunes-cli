import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const PACKAGE_DIR = path.resolve(import.meta.dirname, '..')

/** The built program under test: this checkout's build, or the path to another cli.js in CRUNES_BIN. */
function resolveBin() {
  const choice = process.env.CRUNES_BIN ?? 'local'
  const bin = choice === 'local' ? path.join(PACKAGE_DIR, 'dist', 'cli.js') : path.resolve(choice)
  if (existsSync(bin)) return bin
  throw new Error(
    choice === 'local'
      ? 'CRUNES_BIN=local, but dist/cli.js is missing. Run `npm run build` first.'
      : `CRUNES_BIN must be "local" or the path to a cli.js. Not found: ${bin}`
  )
}

export const CRUNES_BIN = resolveBin()

/** A copy of the environment without settings that would change how crunes behaves. */
function cleanEnv(home, store) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^(CRUNES_|VITEST)|^(CI|NODE_OPTIONS|NODE_ENV)$/i.test(name))
  )
  return { ...env, CRUNES_STORE: store, HOME: home, USERPROFILE: home, NO_COLOR: '1' }
}

/**
 * A temporary project with its own home and crunes store. Call `cleanup()` when done.
 * `files` maps paths relative to the project to their content; objects are written as JSON.
 */
export function makeProject(files = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'crunes-e2e-'))
  const dir = path.join(root, 'project')
  const store = path.join(root, 'store')
  const home = path.join(root, 'home')
  for (const d of [dir, store, home]) mkdirSync(d)

  const write = (base, entries) => {
    for (const [rel, content] of Object.entries(entries)) {
      const file = path.join(base, rel)
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content, null, 2))
    }
  }
  write(dir, files)

  return {
    dir,
    write: entries => write(dir, entries),
    writeStore: entries => write(store, entries),
    exists: rel => existsSync(path.join(dir, rel)),
    env: cleanEnv(home, store),
    run(args, { cwd = dir, input = '', bin = CRUNES_BIN, env = {}, plain = true } = {}) {
      const result = spawnSync(process.execPath, [bin, ...(plain ? ['-p'] : []), ...args], {
        cwd, input, encoding: 'utf8', env: { ...cleanEnv(home, store), ...env }, timeout: 60_000, windowsHide: true,
      })
      const report = [
        `crunes ${args.join(' ')}`, `  program: ${bin}`, `  folder:  ${cwd}`,
        `  exit:    ${result.status ?? result.signal}`, `  stdout:  ${result.stdout}`, `  stderr:  ${result.stderr}`,
      ].join('\n')
      return { code: result.status, stdout: result.stdout, stderr: result.stderr, report }
    },
    cleanup: () => rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }),
  }
}

/** A config entry for an isolate rune kept at `.crunes/runes/<key>/src/index.rune.js`. */
export const runeEntry = (key, allow = []) => ({
  run: { command: `.crunes/runes/${key}/src/index.rune.js`, permissions: { allow } },
})
export const runePath = key => `.crunes/runes/${key}/src/index.rune.js`

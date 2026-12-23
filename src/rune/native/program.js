import path from 'node:path'
import { isPathCommand } from '../../shared/command.js'
import { defaultDeps } from '../api/shell-resolve.js'

const WINDOWS_ENDINGS = ['.com', '.exe', '.cmd', '.bat']
const isBatch = file => /\.(cmd|bat)$/i.test(file)

/**
 * The file a program's name stands for, or null when there is none. With `projectDir`, the tools
 * a project installed for itself come before those on PATH.
 */
export function findProgram(name, { projectDir = null } = {}, deps = defaultDeps()) {
  const windows = deps.platform === 'win32'
  const p = windows ? path.win32 : path.posix
  const names = !windows || WINDOWS_ENDINGS.includes(p.extname(name).toLowerCase())
    ? [name]
    : WINDOWS_ENDINGS.map(ending => name + ending)
  const own = projectDir === null ? [] : [
    p.join(projectDir, 'node_modules', '.bin'),
    ...['.venv', 'venv'].map(env => p.join(projectDir, env, windows ? 'Scripts' : 'bin')),
  ]
  for (const dir of [...own, ...deps.pathDirs]) {
    for (const n of names) {
      const file = p.join(dir, n)
      if (deps.exists(file)) return file
    }
  }
  return null
}

/** A file without an ending, such as mvnw, is a Unix script. On Windows its .cmd or .bat stands beside it. */
function windowsTwin(file, deps) {
  if (deps.platform !== 'win32' || path.win32.extname(file)) return file
  return WINDOWS_ENDINGS.map(ending => file + ending).find(deps.exists) ?? file
}

/**
 * One argument of a batch file, as cmd.exe and the program behind the batch file both read it back
 * unchanged. A quote is doubled rather than escaped: cmd.exe does not know \", would take the
 * argument to end there, and would run what follows a & or | in it. `%%cd:~,%` is a lone %.
 */
function batchArgument(arg) {
  if (/[\r\n\0]/.test(arg)) throw new Error('A .cmd or .bat file cannot be given an argument with a line break.')
  if (/^[\w#$*+\-./:?@\\]+$/.test(arg)) return arg
  return `"${arg.replace(/(\\*)("|$)/g, (_, slashes, quote) => slashes + slashes + (quote && '""')).replaceAll('%', '%%cd:~,%')}"`
}

/** What to start for a command: `{ command, args, options }` for child_process.spawn. */
export function startOf(command, args, { projectDir = null } = {}, deps = defaultDeps()) {
  // Another crunes than the one running may be on PATH, or none.
  if (command === 'crunes') return { command: process.execPath, args: [process.argv[1], ...args], options: {} }
  // Elsewhere the system looks through PATH itself, and knows which files may be started.
  const found = isPathCommand(command)
    ? windowsTwin(command, deps)
    : findProgram(command, { projectDir }, deps.platform === 'win32' ? deps : { ...deps, pathDirs: [] }) ?? command
  if (deps.platform !== 'win32' || !isBatch(found)) return { command: found, args, options: {} }
  const line = [`"${found.replaceAll('%', '%%cd:~,%')}"`, ...args.map(batchArgument)].join(' ')
  return {
    command: deps.env.ComSpec ?? 'cmd.exe',
    args: ['/d', '/e:on', '/v:off', '/s', '/c', `"${line}"`],
    options: { windowsVerbatimArguments: true },
  }
}

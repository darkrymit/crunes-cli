import path from 'node:path'
import { resolveShell, defaultDeps } from '../api/shell-resolve.js'
import { isPathCommand } from '../../shared/command.js'
import { findProgram } from './program.js'

export { isPathCommand }

const ISOLATE_FILE = /\.rune\.m?js$/i
const RUNTIME_BY_EXTENSION = {
  '.js': 'node',
  '.mjs': 'node',
  '.cjs': 'node',
  '.py': 'python',
  '.sh': 'bash',
  '.cmd': 'cmd',
  '.bat': 'cmd',
}

/**
 * The runtime a run block's command selects:
 * 'isolate' | 'node' | 'python' | 'bash' | 'file' (executed directly) | 'program' (looked up on PATH).
 */
export function runtimeOf(command) {
  if (!isPathCommand(command)) return 'program'
  if (ISOLATE_FILE.test(command)) return 'isolate'
  return RUNTIME_BY_EXTENSION[path.extname(command).toLowerCase()] ?? 'file'
}

export class InterpreterNotFoundError extends Error {
  constructor(runtime, tried, hint) {
    super(`No ${runtime} interpreter found. Tried:\n  ${tried.join('\n  ')}\n${hint}`)
    this.name = 'InterpreterNotFoundError'
    this.tried = tried
  }
}

/** Path functions for the platform being resolved for, which tests inject. */
const pathFor = deps => deps.platform === 'win32' ? path.win32 : path.posix

/** First Python that exists: CRUNES_PYTHON, the active virtualenv, a project .venv/ or venv/, then PATH. */
export function findPython(projectDir, deps = defaultDeps()) {
  const win = deps.platform === 'win32'
  const p = pathFor(deps)
  const venvPython = dir => win ? p.join(dir, 'Scripts', 'python.exe') : p.join(dir, 'bin', 'python')
  const tried = []
  const attempt = (label, candidate, args = [], missing = '(unset)') => {
    tried.push(candidate ? `${label}: ${candidate}` : `${label}: ${missing}`)
    return candidate && deps.exists(candidate) ? { command: candidate, args } : null
  }

  const found =
    attempt('CRUNES_PYTHON', deps.env.CRUNES_PYTHON) ??
    attempt('VIRTUAL_ENV', deps.env.VIRTUAL_ENV && venvPython(deps.env.VIRTUAL_ENV)) ??
    attempt('.venv', venvPython(p.join(projectDir, '.venv'))) ??
    attempt('venv', venvPython(p.join(projectDir, 'venv'))) ??
    attempt('python3', findProgram('python3', {}, deps), [], '(not on PATH)') ??
    attempt('python', findProgram('python', {}, deps), [], '(not on PATH)') ??
    (win ? attempt('py -3', findProgram('py', {}, deps), ['-3'], '(not on PATH)') : null)

  if (found) return found
  throw new InterpreterNotFoundError('Python', tried, 'Install Python, or set CRUNES_PYTHON to the interpreter to use.')
}

const pythonCache = new Map()

/**
 * The interpreter a runtime needs as { command, args }, or null when the handler
 * is executed directly (a program, or a file with no known extension).
 */
export function resolveInterpreter(runtime, projectDir) {
  switch (runtime) {
    case 'node':
      return { command: process.execPath, args: [] }
    case 'python': {
      if (!pythonCache.has(projectDir)) pythonCache.set(projectDir, findPython(projectDir))
      return pythonCache.get(projectDir)
    }
    case 'bash':
      return { command: resolveShell('bash').path, args: [] }
    case 'cmd':
      if (process.platform !== 'win32') {
        throw new Error('Windows batch scripts (.cmd/.bat) can only run on Windows.')
      }
      return null // started by startOf, which protects the arguments
    default:
      return null
  }
}

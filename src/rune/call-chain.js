import { CallDepthError } from '../core/errors.js'

/**
 * Runes may call each other, and themselves. What must not happen is a chain of callers that are
 * all waiting and never stops growing. Every rune knows the chain that led to it, as
 * [process id, rune key] pairs: handed over directly inside one process, and through this variable
 * to every process a rune starts, so a script or a `crunes run` in a shell command counts too.
 */
const CHAIN_VARIABLE = 'CRUNES_CALL_CHAIN'

/** A level inside this process costs a few MB, but one that starts a process of its own about 70. */
const DEFAULT_MAX_DEPTH = 16

function maxDepth() {
  const wanted = Number(process.env.CRUNES_MAX_CALL_DEPTH)
  return Number.isInteger(wanted) && wanted > 0 ? wanted : DEFAULT_MAX_DEPTH
}

function isRunning(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return err.code === 'EPERM'
  }
}

/** The callers waiting for this process. One that has ended waits for nothing, so a daemon may restart itself forever. */
export function readCallChain() {
  try {
    const chain = JSON.parse(process.env[CHAIN_VARIABLE] ?? '[]')
    return chain.filter(([pid, key]) => Number.isInteger(pid) && typeof key === 'string' && isRunning(pid))
  } catch {
    return []
  }
}

/** The chain as a rune's own calls see it: its callers, then itself. */
export function withCall(key, callers = readCallChain()) {
  return [...callers, [process.pid, key]]
}

/** Like withCall, but refuses a rune that is called too deep. */
export function enterCall(key, callers = readCallChain()) {
  const max = maxDepth()
  if (callers.length >= max) throw new CallDepthError([...callers.map(([, caller]) => caller), key], max)
  return withCall(key, callers)
}

/** The environment of a process that a rune waits for. */
export function childEnv(chain) {
  return { ...process.env, [CHAIN_VARIABLE]: JSON.stringify(chain) }
}

/** The environment of a background job: nobody waits for it, so a new chain starts with it. */
export function jobEnv() {
  const { [CHAIN_VARIABLE]: _, ...env } = process.env
  return { ...env, CRUNES_JOB: '1' }
}

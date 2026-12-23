import { appendFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { getHistoryPath, getStorePath } from '../store/index.js'
import { readCallChain } from '../rune/call-chain.js'
import { isRunning } from '../job/registry.js'

export const KEEP_DAYS = 30
/** Looking for old entries means listing them all, so only one run in this many does it. */
const CLEAN_UP_ONE_IN = 100
/** A daemon may call runes for days. Beyond this many they are only counted. */
const MAX_CALLS = 1000

/** The entry of this process: a crunes process runs one rune, and what that calls in turn is noted in it. */
let entry = null
/** Where each noted call stands in `calls`, and those that have not ended, with what ends them. */
const positions = new WeakMap()
const open = new Map()

function isOn() {
  if (process.env.CRUNES_HISTORY) return process.env.CRUNES_HISTORY !== '0'
  try {
    // Read here and not through loadConfig: CRUNES_NO_GLOBAL must not switch it back on.
    return JSON.parse(readFileSync(path.join(getStorePath(), 'config.json'), 'utf8')).settings?.history !== false
  } catch {
    return true
  }
}

const folderName = cwd => path.basename(path.resolve(cwd)) || 'root'

/** `<when>~<process id>~<folder>.jsonl`: the name sorts by time and says whether the file is worth opening. */
function fileName(at, cwd) {
  return `${at.replaceAll(':', '')}~${process.pid}~${folderName(cwd)}.jsonl`
}

/**
 * Note that this process starts a rune. The end is added when the process exits, however it does; an
 * entry without one belongs to a run that still goes on or was killed. Nothing here may disturb the
 * run, so a history that cannot be written is left alone.
 *
 * Only facts from this fixed list are kept: never arguments, values, messages or output.
 */
export function recordStart(rune, cwd, { repl = false } = {}) {
  if (entry || !isOn()) return
  try {
    const at = new Date().toISOString()
    const caller = readCallChain().at(-1)
    const start = {
      at, rune, cwd, pid: process.pid, startMs: Math.round(performance.now()),
      ...(repl && { repl }),
      ...(process.env.CRUNES_JOB && { job: true }),
      ...(caller && { parent: caller[0] }),
    }
    const file = path.join(getHistoryPath(), fileName(at, cwd))
    mkdirSync(getHistoryPath(), { recursive: true })
    writeFileSync(file, JSON.stringify(start) + '\n')
    entry = { file, start, outcome: {}, calls: [], moreCalls: 0, files: { n: 0, ms: 0, going: 0 } }
    process.once('exit', recordEnd)
  } catch { /* see above */ }
}

/** Why the run did not succeed: an error code, for a denied permission its kind without the value, for a time limit its length. */
export function recordFailure(code, { message = '', limitMs } = {}) {
  if (!entry) return
  const denied = code === 'PERMISSION_DENIED' ? /^'([a-z.]+):/.exec(message.trim())?.[1] : undefined
  entry.outcome = { code, ...(denied && { denied }), ...(limitMs && { limitMs }) }
}

/**
 * What the rune was asked to do, as far as it is its own words: the commands and options its schema
 * declares and that were given. Values, and names it does not know, are left out. `call` is the
 * entry of a called rune.
 */
export function recordUse(rawArgs, { $commands = [] }, schema, call = null) {
  if (!entry || !schema) return
  const declared = [...(schema.options ?? [])]
  let at = schema
  for (const name of $commands) {
    at = at.commands.find(c => c.name === name)
    declared.push(...(at.options ?? []))
  }
  const known = new Map()
  for (const { flags } of declared) {
    const names = flags.split(/[ ,]+/).filter(f => f.startsWith('-'))
    for (const name of names) known.set(name, names.at(-1))
  }
  const end = rawArgs.indexOf('--')
  const given = (end === -1 ? rawArgs : rawArgs.slice(0, end)).map(a => known.get(String(a).split('=')[0])).filter(Boolean)
  const use = [...$commands, ...new Set(given)]
  if (use.length) Object.assign(call ?? entry.start, { use })
}

/**
 * Something the rune now waits for: `{ rune }`, the program names of a command as `{ run }`, or the
 * host of a web request as `{ http }`, and never more than that. Returns what to call with how it
 * ended; its `call` is the entry, to be given as `caller` for what that rune waits for in turn.
 * It is noted at its beginning, so that a run whose time was up shows what it was stuck on.
 */
export function recordCall(what, caller = null) {
  if (!entry) return () => {}
  if (entry.calls.length >= MAX_CALLS) {
    entry.moreCalls++
    return () => {}
  }
  const began = performance.now()
  const call = { ...what, from: Math.round(began), ...(caller && { in: positions.get(caller) }) }
  positions.set(call, entry.calls.length)
  entry.calls.push(call)
  const ended = how => {
    if (call.ms === undefined) Object.assign(call, { ms: Math.round(performance.now() - began), ...how })
  }
  open.set(call, ended)
  return Object.assign(how => { open.delete(call); ended(how) }, { call })
}

/** A time limit passed: whatever the rune, or the one called as `caller`, still waits for is about to be killed. */
export function recordCutOff(caller = null) {
  const within = call => !caller || call === caller || (call.in !== undefined && within(entry.calls[call.in]))
  for (const [call, ended] of open) if (call !== caller && within(call)) ended({ code: 'CUT_OFF' })
}

/**
 * The function with its file access noted, as one number for the whole run: how often, and for how
 * long at least one was going on. `counts` is false for the later steps of a stream.
 */
export function notingFiles(fn, counts = true) {
  return (...args) => {
    if (!entry) return fn(...args)
    const { files } = entry
    if (counts) files.n++
    if (files.going++ === 0) files.since = performance.now()
    const ended = () => { if (--files.going === 0) files.ms += performance.now() - files.since }
    let result
    try { result = fn(...args) } catch (err) { ended(); throw err }
    if (typeof result?.then === 'function') result.then(ended, ended)
    else ended()
    return result
  }
}

/** There was no such rune, so nothing ran. */
export function dropRecord() {
  if (!entry) return
  process.removeListener('exit', recordEnd)
  rmSync(entry.file, { force: true })
  entry = null
}

export function recordEnd(exit) {
  if (!entry) return
  const { file, start, outcome, calls, moreCalls, files } = entry
  if (files.going) files.ms += performance.now() - files.since
  entry = null
  try {
    // Added and not rewritten: a replaced file can be refused on Windows while someone reads it.
    appendFileSync(file, JSON.stringify({ ...start, ms: Math.round(performance.now()), exit, ...outcome, ...(calls.length && { calls }), ...(moreCalls && { moreCalls }), ...(files.n && { files: { n: files.n, ms: Math.round(files.ms) } }) }) + '\n')
    if (Math.random() < 1 / CLEAN_UP_ONE_IN) removeOld()
  } catch { /* as in recordStart */ }
}

export function removeOld(now = Date.now()) {
  const oldest = new Date(now - KEEP_DAYS * 86_400_000).toISOString().replaceAll(':', '')
  for (const name of names()) if (name < oldest) rmSync(path.join(getHistoryPath(), name), { force: true })
}

export function clearHistory() {
  const all = names()
  for (const name of all) rmSync(path.join(getHistoryPath(), name), { force: true })
  return all.length
}

function names() {
  try {
    return readdirSync(getHistoryPath()).filter(name => name.endsWith('.jsonl'))
  } catch {
    return []
  }
}

/** The last whole line of an entry, or null. A run may be writing it right now. */
function read(name) {
  let text
  try { text = readFileSync(path.join(getHistoryPath(), name), 'utf8') } catch { return null }
  const lines = text.slice(0, text.lastIndexOf('\n') + 1).split('\n').filter(Boolean)
  for (const line of lines.reverse()) {
    try { return JSON.parse(line) } catch { /* the one before it */ }
  }
  return null
}

/** `media` also means `media:media`, as it does for crunes run. */
const sameRune = (wanted, key) => key === wanted || (!wanted.includes(':') && key.slice(key.lastIndexOf(':') + 1) === wanted)

const comparable = p => (process.platform === 'win32' ? p.toLowerCase() : p)
const sameFolder = (a, b) => comparable(path.resolve(a)) === comparable(path.resolve(b))

/**
 * Recorded runs, the latest first, each with its `state`: done, running or unfinished.
 * A run started by another rune is part of that one's entry, and shown by itself only when its name is asked for.
 */
export async function readHistory({ cwd = null, rune = null, pid = null, failed = false, slow = false, limit = Infinity } = {}) {
  const found = []
  const inFolder = cwd && comparable(`~${folderName(cwd)}.jsonl`)
  for (const name of names().sort().reverse()) {
    if (inFolder && !comparable(name).endsWith(inFolder)) continue
    if (pid && name.split('~')[1] !== String(pid)) continue
    const run = read(name)
    if (!run || (cwd && !sameFolder(run.cwd, cwd))) continue
    if (rune ? !sameRune(rune, run.rune) : run.parent && !pid) continue
    const state = run.exit !== undefined ? 'done' : await isRunning({ pid: run.pid, startedAt: run.at }) ? 'running' : 'unfinished'
    if (failed && !(state === 'done' ? run.exit : state === 'unfinished')) continue
    found.push({ ...run, state })
    if (!slow && found.length === limit) break
  }
  return slow ? found.sort((a, b) => (b.ms ?? 0) - (a.ms ?? 0)).slice(0, limit) : found
}

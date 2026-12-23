import ivm from 'isolated-vm'
import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawn as spawnProcess } from 'node:child_process'
import { Readable } from 'node:stream'
import { createUtils } from '../api/index.js'
import { getAutoPermits } from '../api/utils.js'
import { createOsInfo } from '../api/os.js'
import { createModuleResolver } from './resolver.js'
import { DENY_BUILTINS } from './builtins.js'
import { createJob, getJob } from '../../job/index.js'
import { updateJobPid, jobStdoutPath, jobStderrPath, jobStdinPath, jobPgidPath } from '../../job/registry.js'
import { killWindowsShellJob } from '../../job/kill-tree.js'
import { spawnDetachedJob } from '../../job/spawn-detached.js'
import { EOF_SENTINEL } from '../../job/stdin-tail.js'
import fsSync from 'node:fs'
import { ensureProjectIdentity, upsertProject } from '../../project/index.js'
import { isRootless } from '../../store/index.js'
import { hash, hashAsHex, hashAsBase64, hmac, hmacAsHex, hmacAsBase64, encrypt, decrypt, uuid as cryptoUuid, randomHex as cryptoHex, randomBase64 as cryptoBase64, randomBytesFn } from '../api/crypt.js'
import { computeEffectivePermissions, makePermissionChecker } from '../permissions/permissions.js'
import { isVerbose } from '../../shared/output.js'
import * as EMBEDDED from './embedded.js'
import { scopedPermissions, blockModule } from '../../core/rune-entry.js'
import { overlay } from '../../core/extend.js'
import { expandVars } from '../../core/placeholders.js'
import { parseArgs } from '../api/args-parser.js'
import { RuneSession } from '../api/rune.js'
import { readSchemaCache, writeSchemaCache } from '../schema-cache.js'
import { assertSection } from '../../shared/section.js'
import { withTimeLimit, DEFAULT_BUSY_LIMIT_MS } from './time-limit.js'
import { RuneStoppedError, RuneTimeoutError } from '../../core/errors.js'

const __isolationDir = path.dirname(fileURLToPath(import.meta.url))

/** How long a rune's own cleanup may take once it has been stopped, or a REPL input abandoned. */
const CLEANUP_GRACE_MS = 1_000
/** How long crunes may take to stop the commands such a rune was waiting for. */
const STOP_GRACE_MS = 3_000

/** Resolves when `work` settles, or after `ms` if that comes first; null waits for the work. */
async function settledWithin(work, ms) {
  const settled = Promise.resolve(work).catch(() => {})
  if (ms == null) return settled
  let timer
  await Promise.race([settled, new Promise(resolve => { timer = setTimeout(resolve, ms) })])
  clearTimeout(timer)
}

const DYNAMIC_IMPORT_RE = /\bimport\s*\(/

function assertNoDynamicImport(src, runeFile) {
  if (DYNAMIC_IMPORT_RE.test(src)) {
    throw new Error(
      `Rune "${runeFile}" uses dynamic import() which is not supported in the crunes VM.\n` +
      `Use static top-level imports instead: import ... from '...'`
    )
  }
}

// Map from embedded key → source file path (used as fallback in dev/test when EMBEDDED is empty)
const staticModulePaths = {
  md:      path.join(__isolationDir, '../api/md.js'),
  tree:    path.join(__isolationDir, '../api/tree.js'),
  utils:   path.join(__isolationDir, './utils-bootstrap.js'),
  console: path.join(__isolationDir, './console-bootstrap.js'),
}

/** The module a plugin rune's block names; a rune without a repl block has no REPL. */
export function getPluginRunePath(pluginDir, runeKey, pluginJson, mode = 'run') {
  const file = blockModule(pluginJson.runes?.[runeKey], mode, pluginDir)
  if (!file) throw new Error(`Plugin rune "${runeKey}" has no ${mode} block`)
  return file
}

async function compileStaticModule(isolate, key) {
  const src = EMBEDDED[key] || await fs.readFile(staticModulePaths[key], 'utf8')
  return isolate.compileModule(src, { filename: `crunes:${key}` })
}

/**
 * Inject I/O callbacks and utils into the isolate context.
 *
 * md.js and tree.js are compiled as actual ESM isolate modules.
 * utils-bootstrap.js imports them and wires globalThis.utils.
 * All modules come from real files on disk — no eval, no embedded code strings.
 */
const VALID_SIGNALS = new Set(['SIGTERM', 'SIGKILL', 'SIGINT', 'SIGHUP', 'SIGUSR1', 'SIGUSR2'])

export function resolveRuneExecCwd(projectDir, cwdOpt, checkPermission) {
  if (cwdOpt == null || cwdOpt === '') return projectDir
  if (typeof cwdOpt !== 'string') throw new TypeError('rune.exec: opts.cwd must be a string')
  if (path.isAbsolute(cwdOpt)) {
    throw new RangeError(`rune.exec: cwd "${cwdOpt}" must be relative to projectDir`)
  }
  const resolved = path.resolve(projectDir, cwdOpt)
  const rel = path.relative(projectDir, resolved)
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new RangeError(`rune.exec: cwd "${cwdOpt}" escapes projectDir`)
  }
  const realRoot = fsSync.realpathSync.native(projectDir)
  const realTarget = fsSync.realpathSync.native(resolved)
  const realRel = path.relative(realRoot, realTarget)
  if (realRel.startsWith('..') || path.isAbsolute(realRel)) {
    throw new RangeError(`rune.exec: symlinked cwd "${cwdOpt}" escapes projectDir`)
  }
  if (checkPermission) checkPermission('fs.read', cwdOpt)
  return resolved
}

/** Whether rune.exec can run this rune inside this process instead of starting another crunes. */
async function canRunHere(dir, runeKey) {
  if (typeof runeKey !== 'string' || runeKey.startsWith('-')) return false
  const [{ loadConfig }, { runsInSandbox }] = await Promise.all([import('../../core/config.js'), import('../resolver.js')])
  let config
  // An unreadable config is reported by the run itself.
  try { config = loadConfig(dir) } catch { return true }
  return runsInSandbox(config, runeKey, dir).catch(() => false)
}

async function injectUtils(isolate, context, utils, _runeCallback, vars, projectDir, checkPermission, sections, onEvent, runeContext, memoryMb) {
  const currentRuneKey = runeContext?.key ?? null
  const jail = context.global
  const setOps = []
  const setGlobal = (k, v) => setOps.push(jail.set(k, v))
  // Wrap async Reference callbacks so their rejected promises are caught on the
  // host side, preventing Node unhandledRejection events. ivm still receives the
  // rejection via its own internal .then() chain and propagates it into the isolate.
  const asyncRef = (fn) => new ivm.Reference((...args) => {
    const p = fn(...args)
    if (p && typeof p.catch === 'function') p.catch(() => {})
    return p
  })

  setGlobal('$__utils_fs_read', new ivm.Reference(async (relPath, opts) => {
    const content = await utils.fs.read(relPath, opts)
    // Text larger than the isolate aborts the whole process while being copied in. V8 stores
    // a string at two bytes per character as soon as one character is outside Latin-1.
    const limit = memoryMb * 1024 * 1024
    if (content && content.length * 2 > limit && (content.length > limit || /[^\u0000-\u00ff]/.test(content))) {
      throw new Error(`fs.read: "${relPath}" does not fit in the ${memoryMb} MB sandbox. Read it with fs.readLinesStream() instead.`)
    }
    return content
  }))
  setGlobal('$__utils_fs_resolve', new ivm.Reference(async (relPath) => {
    return utils.fs.resolve(relPath)
  }))
  setGlobal('$__utils_fs_exists', new ivm.Reference(async (relPath) => {
    return utils.fs.exists(relPath)
  }))
  setGlobal('$__utils_fs_glob', new ivm.Reference(async (pattern, opts) => {
    return utils.fs.glob(pattern, opts)
  }))
  setGlobal('$__utils_fs_write', new ivm.Reference(async (relPath, content) => {
    return utils.fs.write(relPath, content)
  }))
  setGlobal('$__utils_fs_copy', new ivm.Reference(async (src, dest) => {
    await utils.fs.copy(src, dest)
  }))
  setGlobal('$__utils_fs_remove', new ivm.Reference(async (relPath, opts) => {
    return utils.fs.remove(relPath, opts)
  }))
  setGlobal('$__utils_fs_move', new ivm.Reference(async (src, dest) => {
    return utils.fs.move(src, dest)
  }))
  setGlobal('$__utils_fs_stat', new ivm.Reference(async (relPath) => {
    return utils.fs.stat(relPath)
  }))
  setGlobal('$__utils_fs_mkdir', new ivm.Reference(async (relPath) => {
    return utils.fs.mkdir(relPath)
  }))
  setGlobal('$__utils_fs_read_bytes', new ivm.Reference(async (relPath, opts) => {
    const bytes = await utils.fs.readBytes(relPath, opts)
    if (!bytes) return null
    const copy = new Uint8Array(bytes.length)
    copy.set(bytes)
    return copy.buffer
  }))
  setGlobal('$__utils_fs_write_bytes', new ivm.Reference(async (relPath, arrayBuffer, byteOffset, byteLength) => {
    const bytes = new Uint8Array(arrayBuffer, byteOffset ?? 0, byteLength ?? arrayBuffer.byteLength)
    return utils.fs.writeBytes(relPath, bytes)
  }))
  setGlobal('$__utils_fs_append', new ivm.Reference(async (relPath, content) => {
    return utils.fs.append(relPath, content)
  }))
  setGlobal('$__utils_fs_append_bytes', new ivm.Reference(async (relPath, arrayBuffer, byteOffset, byteLength) => {
    const bytes = new Uint8Array(arrayBuffer, byteOffset ?? 0, byteLength ?? arrayBuffer.byteLength)
    return utils.fs.appendBytes(relPath, bytes)
  }))
  setGlobal('$__utils_fs_chmod', new ivm.Reference(async (relPath, mode) => {
    return utils.fs.chmod(relPath, mode)
  }))
  setGlobal('$__utils_fs_prepend', new ivm.Reference(async (relPath, content) => {
    return utils.fs.prepend(relPath, content)
  }))
  const watchers = new Map()
  let nextWatcherId = 1
  setGlobal('$__utils_fs_watch', new ivm.Reference((patternRef, callbackRef, optsRef) => {
    const pattern = typeof patternRef === 'object' && patternRef.copySync ? patternRef.copySync() : patternRef
    const opts    = typeof optsRef    === 'object' && optsRef.copySync    ? optsRef.copySync()    : (optsRef ?? {})
    const id = nextWatcherId++
    const handle = utils.fs.watch(pattern, (event) => {
      callbackRef.apply(undefined, [event], { arguments: { copy: true } }).catch(() => {})
    }, opts)
    watchers.set(id, handle)
    return id
  }))
  setGlobal('$__utils_fs_watch_stop', new ivm.Reference((id) => {
    const handle = watchers.get(id)
    if (handle) {
      handle.stop()
      watchers.delete(id)
    }
  }))

  const streams = new Map()
  let nextStreamId = 1

  setGlobal('$__utils_fs_readStream', new ivm.Reference(async (relPath) => {
    const iter = utils.fs.readStreamIter(relPath)[Symbol.asyncIterator]()
    const id = nextStreamId++
    streams.set(id, iter)
    return id
  }))
  setGlobal('$__utils_fs_readStream_next', new ivm.Reference(async (id) => {
    const iter = streams.get(id)
    if (!iter) throw new Error(`Invalid read stream ID: ${id}`)
    const { value, done } = await iter.next()
    if (done) {
      streams.delete(id)
      return null
    }
    const copy = new Uint8Array(value.length)
    copy.set(value)
    return copy.buffer
  }))

  setGlobal('$__utils_fs_readLines', asyncRef(async (relPath, opts) => {
    const iter = utils.fs.readLinesIter(relPath, opts)
    const id = nextStreamId++
    streams.set(id, iter)
    return id
  }))
  setGlobal('$__utils_fs_readLines_next', asyncRef(async (id) => {
    const iter = streams.get(id)
    if (!iter) throw new Error(`Invalid line stream ID: ${id}`)
    const { value, done } = await iter.next()
    if (done) {
      streams.delete(id)
      return null
    }
    return value
  }))
  setGlobal('$__utils_fs_readLines_cancel', asyncRef(async (id) => {
    const iter = streams.get(id)
    streams.delete(id)
    await iter?.return()
  }))

  setGlobal('$__utils_fs_writeStream', new ivm.Reference(async (relPath) => {
    const ref = await utils.fs.writeStreamRef(relPath)
    const id = nextStreamId++
    streams.set(id, ref)
    return id
  }))
  setGlobal('$__utils_fs_appendStream', new ivm.Reference(async (relPath) => {
    const ref = await utils.fs.appendStreamRef(relPath)
    const id = nextStreamId++
    streams.set(id, ref)
    return id
  }))
  setGlobal('$__utils_fs_writeStream_write', new ivm.Reference(async (id, arrayBuffer, byteOffset, byteLength) => {
    const ref = streams.get(id)
    if (!ref) throw new Error(`Invalid write stream ID: ${id}`)
    const bytes = new Uint8Array(arrayBuffer, byteOffset ?? 0, byteLength ?? arrayBuffer.byteLength)
    await ref.write(bytes)
  }))
  setGlobal('$__utils_fs_writeStream_close', new ivm.Reference(async (id) => {
    const ref = streams.get(id)
    if (!ref) throw new Error(`Invalid write stream ID: ${id}`)
    await ref.close()
    streams.delete(id)
  }))
  const shellHandles = new Map()
  let nextShellHandle = 0

  setGlobal('$__utils_shell_exec', asyncRef(async (cmd, opts, stdinStreamId) => {
    let stdinStream
    if (stdinStreamId !== undefined && stdinStreamId !== null) {
      const { PassThrough } = await import('node:stream')
      const stream = new PassThrough()
      stdinStream = stream
      
      const wrapped = {
        write(chunk) {
          return new Promise((resolve, reject) => {
            const onDrain = () => {
              stream.removeListener('error', onError)
              resolve()
            }
            const onError = (err) => {
              stream.removeListener('drain', onDrain)
              reject(err)
            }
            
            if (!stream.write(chunk)) {
              stream.once('drain', onDrain)
              stream.once('error', onError)
            } else {
              resolve()
            }
          })
        },
        close() {
          return new Promise((resolve, reject) => {
            const onError = (err) => reject(err)
            stream.once('error', onError)
            stream.end(() => {
              stream.removeListener('error', onError)
              resolve()
            })
          })
        }
      }
      streams.set(stdinStreamId, wrapped)
    }
    
    // Only override opts.stdin when a stream was actually established. The
    // unconditional spread clobbered a plain-string stdin from the isolate
    // with undefined, so the child never received EOF.
    const res = await utils.shell.exec(cmd, stdinStream ? { ...opts, stdin: stdinStream } : opts)
    
    if (res && typeof res === 'object') {
      if (res.stdout instanceof Uint8Array) {
        const copy = new Uint8Array(res.stdout)
        const ab = copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength)
        return {
          stdout: ab,
          stderr: res.stderr,
          exitCode: res.exitCode,
          ok: res.ok,
        }
      } else {
        return {
          stdout: res.stdout,
          stderr: res.stderr,
          exitCode: res.exitCode,
          ok: res.ok,
        }
      }
    }
    return res
  }))
  setGlobal('$__utils_shell_spawn_open', new ivm.Reference((cmd, opts) => {
    const session = utils.shell.spawn(cmd, opts)
    const id = String(nextShellHandle++)
    shellHandles.set(id, session)
    return id
  }))
  setGlobal('$__utils_shell_spawn_start', new ivm.Reference((id) => {
    const handle = shellHandles.get(id)
    if (handle) handle.open()
  }))
  setGlobal('$__utils_shell_spawn_write', new ivm.Reference((idRef, chunkRef) => {
    const id = typeof idRef === 'object' && idRef.copySync ? idRef.copySync() : idRef
    const chunk = typeof chunkRef === 'object' && chunkRef.copySync ? chunkRef.copySync() : chunkRef
    const handle = shellHandles.get(id)
    if (handle) {
      if (chunk instanceof ArrayBuffer) {
        handle.write(Buffer.from(chunk))
      } else {
        handle.write(chunk)
      }
    }
  }))
  setGlobal('$__utils_shell_spawn_end', new ivm.Reference((id) => {
    const handle = shellHandles.get(id)
    if (handle) {
      handle.proc.stdin.end()
    }
  }))
  setGlobal('$__utils_shell_spawn_on', new ivm.Reference((idRef, typeRef, eventRef, callbackRef) => {
    const id = typeof idRef === 'object' && idRef.copySync ? idRef.copySync() : idRef
    const type = typeof typeRef === 'object' && typeRef.copySync ? typeRef.copySync() : typeRef
    const event = typeof eventRef === 'object' && eventRef.copySync ? eventRef.copySync() : eventRef
    const handle = shellHandles.get(id)
    if (handle) {
      handle.setHandler(type, event, callbackRef)
    }
  }))
  setGlobal('$__utils_shell_spawn_kill', new ivm.Reference((id, signal) => {
    const handle = shellHandles.get(id)
    if (handle) {
      handle.kill(signal ?? undefined)
      shellHandles.delete(id)
    }
  }))

  setGlobal('$__utils_shell_job_start', asyncRef(async (cmd, opts) => {
    checkPermission('shell.job.start', cmd)
    return utils.shell.createShellJob(cmd, opts, {
      createJob, updateJobPid, jobStdoutPath, jobStderrPath, jobStdinPath, jobPgidPath,
      spawnedBy: currentRuneKey, projectDir,
    })
  }))
  setGlobal('$__utils_shell_job_write', asyncRef(async (id, text) => {
    checkPermission('shell.job.write', null)
    const record = await getJob(projectDir, id)
    if (!record) throw new Error(`Unknown job: ${id}`)
    const logPath = jobStdinPath(projectDir, id)
    await fsSync.promises.appendFile(logPath, text + '\n', 'utf8')
  }))
  setGlobal('$__utils_shell_job_write_eof', asyncRef(async (id) => {
    checkPermission('shell.job.write', null)
    const record = await getJob(projectDir, id)
    if (!record) throw new Error(`Unknown job: ${id}`)
    const logPath = jobStdinPath(projectDir, id)
    await fsSync.promises.appendFile(logPath, EOF_SENTINEL + '\n', 'utf8')
  }))
  setGlobal('$__utils_shell_job_kill', asyncRef(async (id, signal) => {
    checkPermission('shell.job.kill', null)
    const sig = signal ?? 'SIGTERM'
    if (!VALID_SIGNALS.has(sig)) throw new Error(`Invalid signal: ${sig}`)
    const record = await getJob(projectDir, id)
    if (!record) return
    if (process.platform === 'win32') {
      await killWindowsShellJob(projectDir, record)
    } else {
      try { process.kill(-record.pid, sig) } catch {}
    }
  }))
  setGlobal('$__utils_shell_job_exists', asyncRef(async (id) => {
    checkPermission('shell.job.exists', null)
    const record = await getJob(projectDir, id)
    if (!record) return false
    try { process.kill(record.pid, 0); return true } catch { return false }
  }))
  setGlobal('$__utils_shell_job_stdout', asyncRef(async (id) => {
    checkPermission('shell.job.read', null)
    const record = await getJob(projectDir, id)
    if (!record) throw new Error(`Unknown job: ${id}`)
    const logPath = jobStdoutPath(projectDir, id)
    if (!fsSync.existsSync(logPath)) return ''
    return fsSync.promises.readFile(logPath, 'utf8')
  }))
  setGlobal('$__utils_shell_job_stderr', asyncRef(async (id) => {
    checkPermission('shell.job.read', null)
    const record = await getJob(projectDir, id)
    if (!record) throw new Error(`Unknown job: ${id}`)
    const logPath = jobStderrPath(projectDir, id)
    if (!fsSync.existsSync(logPath)) return ''
    return fsSync.promises.readFile(logPath, 'utf8')
  }))

  setGlobal('$__utils_section_emit', new ivm.Reference((sectionOrArray) => {
    const items = Array.isArray(sectionOrArray) ? sectionOrArray : [sectionOrArray]
    for (const section of items) {
      assertSection(section)
      if (onEvent) onEvent({ type: 'section', section })
    }
  }))
  setGlobal('$__utils_section_create', new ivm.Reference((name, data, opts) => {
    return utils.section.create(name, data, opts)
  }))
  setGlobal('$__utils_section_match', new ivm.Reference((sectionName, patterns) => {
    return utils.section.match(sectionName, patterns)
  }))
  setGlobal('$__utils_section_selected', new ivm.Reference(() => {
    return utils.section.selected() ?? undefined
  }))
  setGlobal('$__utils_rune_exec', asyncRef(async (runeKey, args, opts) => {
    const repl = opts?.repl === true
    if (repl) {
      checkPermission('rune.repl', runeKey)
    } else {
      checkPermission('rune.run', runeKey)
    }
    const targetCwd = resolveRuneExecCwd(projectDir, opts?.cwd, checkPermission)
    if (!repl && opts?.stdin == null && await canRunHere(targetCwd, runeKey)) {
      const { runCaptured } = await import('../commands/run.js')
      const controller = new AbortController()
      const running = runCaptured({ key: runeKey, runeArgs: args ?? [], projectRoot: targetCwd, signal: controller.signal })
      const untrack = utils.trackStop(() => { controller.abort(); return running.catch(() => {}) })
      return running.finally(untrack)
    }
    const cliPath = process.argv[1]
    const cliArgs = repl
      ? [cliPath, '--cwd', targetCwd, 'repl', '--format', 'jsonl', runeKey, ...(args ?? [])]
      : [cliPath, '--cwd', targetCwd, 'run', '--format', 'jsonl', runeKey, ...(args ?? [])]
    const child = spawnProcess(
      process.execPath,
      cliArgs,
      { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, CRUNES_NO_TIMEOUT: '1' }, windowsHide: true }
    )
    const stdinInput = opts?.stdin
    if (stdinInput !== undefined && stdinInput !== null) {
      if (typeof stdinInput === 'string') {
        child.stdin.write(stdinInput)
        child.stdin.end()
      } else if (stdinInput && typeof stdinInput.pipe === 'function') {
        stdinInput.pipe(child.stdin)
      } else {
        child.stdin.end()
      }
    } else {
      child.stdin.end()
    }
    utils.trackChild(child)
    let stdout = '', stderr = ''
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr += chunk })
    const exitCode = await new Promise(resolve => child.on('close', resolve))
    const sections = []
    for (const line of stdout.split('\n')) {
      if (!line.trim()) continue
      try {
        const parsed = JSON.parse(line)
        if (parsed.type === 'section') sections.push(parsed.section)
      } catch {}
    }
    return { sections, stdout, stderr, exitCode, ok: exitCode === 0 }
  }))
  setGlobal('$__utils_rune_spawn_open', new ivm.Reference((runeKey, args, opts) => {
    const repl = opts?.repl === true
    if (repl) {
      checkPermission('rune.repl', runeKey)
    } else {
      checkPermission('rune.run', runeKey)
    }
    const targetCwd = resolveRuneExecCwd(projectDir, opts?.cwd, checkPermission)
    const session = new RuneSession(runeKey, args, { cliPath: process.argv[1], projectDir: targetCwd, repl })
    const id = String(nextShellHandle++)
    shellHandles.set(id, session)
    return id
  }))
  setGlobal('$__utils_rune_spawn_start', new ivm.Reference((id) => {
    const handle = shellHandles.get(id)
    if (handle) handle.open()
  }))
  setGlobal('$__utils_rune_spawn_on', new ivm.Reference((idRef, typeRef, eventRef, callbackRef) => {
    const id = typeof idRef === 'object' && idRef.copySync ? idRef.copySync() : idRef
    const type = typeof typeRef === 'object' && typeRef.copySync ? typeRef.copySync() : typeRef
    const event = typeof eventRef === 'object' && eventRef.copySync ? eventRef.copySync() : eventRef
    const handle = shellHandles.get(id)
    if (handle) handle.setHandler(type, event, callbackRef)
  }))
  setGlobal('$__utils_rune_spawn_kill', new ivm.Reference((id, signal) => {
    const handle = shellHandles.get(id)
    if (handle) { handle.kill(signal ?? undefined); shellHandles.delete(id) }
  }))
  setGlobal('$__utils_rune_spawn_write', new ivm.Reference((id, text) => {
    const handle = shellHandles.get(id)
    if (handle) handle.write(text)
  }))
  setGlobal('$__utils_rune_spawn_write_command', new ivm.Reference((id, nameOrText, args) => {
    const handle = shellHandles.get(id)
    if (handle) handle.writeCommand(nameOrText, args ?? undefined)
  }))
  setGlobal('$__utils_rune_spawn_write_eof', new ivm.Reference((id) => {
    const handle = shellHandles.get(id)
    if (handle) handle.writeEof()
  }))
  setGlobal('$__utils_rune_spawn_write_interrupt', new ivm.Reference((id) => {
    const handle = shellHandles.get(id)
    if (handle) handle.writeInterrupt()
  }))
  setGlobal('$__utils_rune_spawn_stdin_write', new ivm.Reference((id, chunk) => {
    const handle = shellHandles.get(id)
    if (handle) handle.stdin.write(chunk)
  }))
  setGlobal('$__utils_rune_job_start', asyncRef(async (runeKey, args, opts) => {
    const repl = opts?.repl ?? false
    checkPermission(repl ? 'rune.repl' : 'rune.job.start', runeKey)
    const cliPath = process.argv[1]
    const { id } = await createJob(null, { type: 'rune', spawnedBy: currentRuneKey, runeKey, projectDir, args: args ?? [] })
    const cliArgs = repl
      ? [cliPath, '--cwd', projectDir, 'repl', '--format', 'jsonl', runeKey, ...(args ?? [])]
      : [cliPath, '--cwd', projectDir, 'run', '--format', 'jsonl', runeKey, ...(args ?? [])]
    let childEnv = { ...process.env, CRUNES_NO_TIMEOUT: '1' }
    if (repl) {
      const stdinLog = jobStdinPath(projectDir, id)
      fsSync.writeFileSync(stdinLog, '')
      childEnv = { ...childEnv, CRUNES_STDIN_LOG: stdinLog }
    }
    const { pid } = spawnDetachedJob(process.execPath, cliArgs, {
      outPath: jobStdoutPath(projectDir, id),
      errPath: jobStderrPath(projectDir, id),
      env:     childEnv,
    })
    await updateJobPid(projectDir, id, pid)
    return { id }
  }))
  setGlobal('$__utils_rune_job_kill', asyncRef(async (id, signal) => {
    const sig = signal ?? 'SIGTERM'
    if (!VALID_SIGNALS.has(sig)) throw new Error(`Invalid signal: ${sig}`)
    checkPermission('rune.job.kill', null)
    const record = await getJob(projectDir, id)
    if (!record) return
    try { process.kill(record.pid, sig) } catch { /* already gone */ }
  }))
  setGlobal('$__utils_rune_job_exists', asyncRef(async (id) => {
    checkPermission('rune.job.exists', null)
    const record = await getJob(projectDir, id)
    if (!record) return false
    try { process.kill(record.pid, 0); return true } catch { return false }
  }))
  setGlobal('$__utils_rune_job_stdout', asyncRef(async (id) => {
    checkPermission('rune.job.read', null)
    const record = await getJob(projectDir, id)
    if (!record) throw new Error(`Unknown job: ${id}`)
    const logPath = jobStdoutPath(projectDir, id)
    if (!fsSync.existsSync(logPath)) return ''
    return fsSync.promises.readFile(logPath, 'utf8')
  }))
  setGlobal('$__utils_rune_job_stderr', asyncRef(async (id) => {
    checkPermission('rune.job.read', null)
    const record = await getJob(projectDir, id)
    if (!record) throw new Error(`Unknown job: ${id}`)
    const logPath = jobStderrPath(projectDir, id)
    if (!fsSync.existsSync(logPath)) return ''
    return fsSync.promises.readFile(logPath, 'utf8')
  }))
  setGlobal('$__utils_rune_job_sections', asyncRef(async (id) => {
    checkPermission('rune.job.read', null)
    const record = await getJob(projectDir, id)
    if (!record) throw new Error(`Unknown job: ${id}`)
    const logPath = jobStdoutPath(projectDir, id)
    if (!fsSync.existsSync(logPath)) return []
    const content = await fsSync.promises.readFile(logPath, 'utf8')
    const sections = []
    for (const line of content.split('\n')) {
      if (!line.trim()) continue
      try {
        const parsed = JSON.parse(line)
        if (parsed.type === 'section') sections.push(parsed.section)
      } catch {}
    }
    return sections
  }))
  setGlobal('$__utils_rune_job_write', asyncRef(async (id, text) => {
    checkPermission('rune.job.write', null)
    const record = await getJob(projectDir, id)
    if (!record) throw new Error(`Unknown job: ${id}`)
    const logPath = jobStdinPath(projectDir, id)
    await fsSync.promises.appendFile(logPath, JSON.stringify({ type: 'line', text }) + '\n', 'utf8')
  }))
  setGlobal('$__utils_rune_job_write_command', asyncRef(async (id, nameOrText, args) => {
    checkPermission('rune.job.write', null)
    const record = await getJob(projectDir, id)
    if (!record) throw new Error(`Unknown job: ${id}`)
    const logPath = jobStdinPath(projectDir, id)
    let payload
    if (typeof nameOrText === 'string' && (args === undefined || args === null)) {
      payload = { type: 'command', text: nameOrText }
    } else if (typeof nameOrText === 'string' && typeof args === 'object' && args !== null) {
      const name = nameOrText.startsWith('/') ? nameOrText.slice(1) : nameOrText
      payload = { type: 'command', args: { $command: name, $commands: [name], ...args } }
    } else if (typeof nameOrText === 'object' && nameOrText !== null) {
      payload = { type: 'command', args: nameOrText }
    } else {
      throw new TypeError('writeCommand requires a command string or command name and args object')
    }
    await fsSync.promises.appendFile(logPath, JSON.stringify(payload) + '\n', 'utf8')
  }))
  setGlobal('$__utils_rune_job_write_eof', asyncRef(async (id) => {
    checkPermission('rune.job.write', null)
    const record = await getJob(projectDir, id)
    if (!record) throw new Error(`Unknown job: ${id}`)
    const logPath = jobStdinPath(projectDir, id)
    await fsSync.promises.appendFile(logPath, JSON.stringify({ type: 'eof', text: '' }) + '\n', 'utf8')
  }))
  setGlobal('$__utils_time_after', new ivm.Reference((ms) => {
    return new Promise(resolve => setTimeout(resolve, ms).unref())
  }))
  setGlobal('$__utils_time_after_ref', new ivm.Reference((ms) => {
    return new Promise(resolve => setTimeout(resolve, ms))
  }))
  setGlobal('$__utils_notify_send', new ivm.Reference(async (title, message, opts) => {
    return utils.notify.send(title, message, opts)
  }))

  // Web Crypto bridge — CryptoKey handle map (keys never cross ivm boundary)
  const cryptoKeyHandles = new Map()
  let nextCryptoKeyId = 1
  const subtle = globalThis.crypto.subtle

  function storeCryptoKey(key) {
    const id = nextCryptoKeyId++
    cryptoKeyHandles.set(id, key)
    return { __cryptoKeyHandle: id, type: key.type, extractable: key.extractable, algorithm: key.algorithm, usages: key.usages }
  }

  function resolveKey(handle) {
    if (handle?.__cryptoKeyHandle == null) throw new Error('Invalid CryptoKey handle')
    const key = cryptoKeyHandles.get(handle.__cryptoKeyHandle)
    if (!key) throw new Error(`Unknown CryptoKey handle: ${handle.__cryptoKeyHandle}`)
    return key
  }

  setGlobal('$__webcrypto_random_uuid', new ivm.Reference(() => globalThis.crypto.randomUUID()))

  setGlobal('$__webcrypto_get_random_values', new ivm.Reference((arrayBuffer) => {
    const arr = new Uint8Array(arrayBuffer)
    globalThis.crypto.getRandomValues(arr)
    return arr.buffer
  }))

  setGlobal('$__webcrypto_subtle_digest', new ivm.Reference(async (algorithm, data) => {
    return subtle.digest(algorithm, data)
  }))

  setGlobal('$__webcrypto_subtle_sign', new ivm.Reference(async (algorithm, keyHandle, data) => {
    const key = resolveKey(keyHandle)
    return subtle.sign(algorithm, key, data)
  }))

  setGlobal('$__webcrypto_subtle_verify', new ivm.Reference(async (algorithm, keyHandle, signature, data) => {
    const key = resolveKey(keyHandle)
    return subtle.verify(algorithm, key, signature, data)
  }))

  setGlobal('$__webcrypto_subtle_encrypt', new ivm.Reference(async (algorithm, keyHandle, data) => {
    const key = resolveKey(keyHandle)
    return subtle.encrypt(algorithm, key, data)
  }))

  setGlobal('$__webcrypto_subtle_decrypt', new ivm.Reference(async (algorithm, keyHandle, data) => {
    const key = resolveKey(keyHandle)
    return subtle.decrypt(algorithm, key, data)
  }))

  setGlobal('$__webcrypto_subtle_generate_key', new ivm.Reference(async (algorithm, extractable, usages) => {
    const result = await subtle.generateKey(algorithm, extractable, usages)
    if (result.privateKey) {
      return { privateKey: storeCryptoKey(result.privateKey), publicKey: storeCryptoKey(result.publicKey) }
    }
    return storeCryptoKey(result)
  }))

  setGlobal('$__webcrypto_subtle_import_key', new ivm.Reference(async (format, keyData, algorithm, extractable, usages) => {
    const key = await subtle.importKey(format, keyData, algorithm, extractable, usages)
    return storeCryptoKey(key)
  }))

  setGlobal('$__webcrypto_subtle_export_key', new ivm.Reference(async (format, keyHandle) => {
    const key = resolveKey(keyHandle)
    return subtle.exportKey(format, key)
  }))

  setGlobal('$__webcrypto_subtle_derive_key', new ivm.Reference(async (algorithm, baseKeyHandle, derivedKeyAlg, extractable, usages) => {
    const baseKey = resolveKey(baseKeyHandle)
    const key = await subtle.deriveKey(algorithm, baseKey, derivedKeyAlg, extractable, usages)
    return storeCryptoKey(key)
  }))

  setGlobal('$__webcrypto_subtle_derive_bits', new ivm.Reference(async (algorithm, baseKeyHandle, length) => {
    const baseKey = resolveKey(baseKeyHandle)
    return subtle.deriveBits(algorithm, baseKey, length)
  }))

  setGlobal('$__webcrypto_subtle_wrap_key', new ivm.Reference(async (format, keyHandle, wrappingKeyHandle, wrapAlgorithm) => {
    const key = resolveKey(keyHandle)
    const wrappingKey = resolveKey(wrappingKeyHandle)
    return subtle.wrapKey(format, key, wrappingKey, wrapAlgorithm)
  }))

  setGlobal('$__webcrypto_subtle_unwrap_key', new ivm.Reference(async (format, wrappedData, unwrappingKeyHandle, unwrapAlg, unwrappedAlg, extractable, usages) => {
    const unwrappingKey = resolveKey(unwrappingKeyHandle)
    const key = await subtle.unwrapKey(format, wrappedData, unwrappingKey, unwrapAlg, unwrappedAlg, extractable, usages)
    return storeCryptoKey(key)
  }))

  setGlobal('$__utils_json_read', new ivm.Reference(async (relPath, opts) => {
    return utils.json.read(relPath, opts)
  }))
  setGlobal('$__utils_json_readPath', new ivm.Reference(async (relPath, jsonPath, fallback, opts) => {
    return utils.json.readPath(relPath, jsonPath, fallback, opts)
  }))
  setGlobal('$__utils_json_readPathAll', new ivm.Reference(async (relPath, jsonPath, fallback, opts) => {
    return utils.json.readPathAll(relPath, jsonPath, fallback, opts)
  }))
  setGlobal('$__utils_json_write', new ivm.Reference(async (relPath, data, opts) => {
    await utils.json.write(relPath, data, opts)
  }))
  setGlobal('$__utils_json_writePath', new ivm.Reference(async (relPath, jsonPath, value, opts) => {
    await utils.json.writePath(relPath, jsonPath, value, opts)
  }))
  setGlobal('$__utils_json_parse', new ivm.Reference((text, opts) => {
    return utils.json.parse(text, opts)
  }))
  setGlobal('$__utils_json_stringify', new ivm.Reference((data, opts) => {
    return utils.json.stringify(data, opts)
  }))
  setGlobal('$__utils_yaml_read', new ivm.Reference(async (relPath, opts) => {
    return utils.yaml.read(relPath, opts)
  }))
  setGlobal('$__utils_yaml_write', new ivm.Reference(async (relPath, data, opts) => {
    await utils.yaml.write(relPath, data, opts)
  }))
  setGlobal('$__utils_yaml_parse', new ivm.Reference((text) => {
    return utils.yaml.parse(text)
  }))
  setGlobal('$__utils_yaml_stringify', new ivm.Reference((data, opts) => {
    return utils.yaml.stringify(data, opts)
  }))
  setGlobal('$__utils_yaml_readPath', new ivm.Reference(async (relPath, jsonPath, fallback) => {
    return utils.yaml.readPath(relPath, jsonPath, fallback)
  }))
  setGlobal('$__utils_yaml_readPathAll', new ivm.Reference(async (relPath, jsonPath, fallback) => {
    return utils.yaml.readPathAll(relPath, jsonPath, fallback)
  }))
  setGlobal('$__utils_yaml_writePath', new ivm.Reference(async (relPath, jsonPath, value, opts) => {
    await utils.yaml.writePath(relPath, jsonPath, value, opts)
  }))
  setGlobal('$__utils_xml_read', new ivm.Reference(async (relPath, opts) => {
    return utils.xml.read(relPath, opts)
  }))
  setGlobal('$__utils_xml_write', new ivm.Reference(async (relPath, data, opts) => {
    await utils.xml.write(relPath, data, opts)
  }))
  setGlobal('$__utils_xml_parse', new ivm.Reference((text) => {
    return utils.xml.parse(text)
  }))
  setGlobal('$__utils_xml_stringify', new ivm.Reference((data, opts) => {
    return utils.xml.stringify(data, opts)
  }))
  setGlobal('$__utils_xml_readPath', new ivm.Reference(async (relPath, jsonPath, fallback) => {
    return utils.xml.readPath(relPath, jsonPath, fallback)
  }))
  setGlobal('$__utils_xml_readPathAll', new ivm.Reference(async (relPath, jsonPath, fallback) => {
    return utils.xml.readPathAll(relPath, jsonPath, fallback)
  }))
  setGlobal('$__utils_xml_writePath', new ivm.Reference(async (relPath, jsonPath, value, opts) => {
    await utils.xml.writePath(relPath, jsonPath, value, opts)
  }))

  // csv streams share the same streams Map as fs streams
  setGlobal('$__utils_csv_read', new ivm.Reference(async (relPath, opts) => {
    return utils.csv.read(relPath, opts)
  }))
  setGlobal('$__utils_csv_read_objects', new ivm.Reference(async (relPath, opts) => {
    return utils.csv.readObjects(relPath, opts)
  }))
  setGlobal('$__utils_csv_write', new ivm.Reference(async (relPath, rows, opts) => {
    await utils.csv.write(relPath, rows, opts)
  }))
  setGlobal('$__utils_csv_write_objects', new ivm.Reference(async (relPath, data, opts) => {
    await utils.csv.writeObjects(relPath, data, opts)
  }))
  setGlobal('$__utils_csv_headers', new ivm.Reference(async (relPath, opts) => {
    return utils.csv.headers(relPath, opts)
  }))
  setGlobal('$__utils_csv_count', new ivm.Reference(async (relPath, opts) => {
    return utils.csv.count(relPath, opts)
  }))
  setGlobal('$__utils_csv_append', new ivm.Reference(async (relPath, rows, opts) => {
    await utils.csv.append(relPath, rows, opts)
  }))
  setGlobal('$__utils_csv_append_objects', new ivm.Reference(async (relPath, data, opts) => {
    await utils.csv.appendObjects(relPath, data, opts)
  }))
  setGlobal('$__utils_csv_parse', new ivm.Reference((content, opts) => {
    return utils.csv.parse(content, opts)
  }))
  setGlobal('$__utils_csv_parse_objects', new ivm.Reference((content, opts) => {
    return utils.csv.parseObjects(content, opts)
  }))
  setGlobal('$__utils_csv_stringify', new ivm.Reference((rows, opts) => {
    return utils.csv.stringify(rows, opts)
  }))
  setGlobal('$__utils_csv_stringify_objects', new ivm.Reference((data, opts) => {
    return utils.csv.stringifyObjects(data, opts)
  }))
  setGlobal('$__utils_csv_readStream', new ivm.Reference(async (relPath, opts) => {
    const iter = utils.csv.readStreamIter(relPath, opts)[Symbol.asyncIterator]()
    const id = nextStreamId++
    streams.set(id, iter)
    return id
  }))
  setGlobal('$__utils_csv_readStream_next', new ivm.Reference(async (id) => {
    const iter = streams.get(id)
    if (!iter) throw new Error(`Invalid csv read stream ID: ${id}`)
    const { value, done } = await iter.next()
    if (done) {
      streams.delete(id)
      return null
    }
    return value
  }))
  setGlobal('$__utils_csv_readObjectsStream', new ivm.Reference(async (relPath, opts) => {
    const { columns, aliases, rows } = utils.csv.readObjectsStreamIter(relPath, opts)
    const id = nextStreamId++
    const iter = rows[Symbol.asyncIterator]()
    streams.set(id, { iter, columns, aliases })
    return id
  }))
  setGlobal('$__utils_csv_readObjectsStream_meta', new ivm.Reference(async (id) => {
    const entry = streams.get(id)
    if (!entry) throw new Error(`Invalid csv read objects stream ID: ${id}`)
    const [columns, aliases] = await Promise.all([entry.columns, entry.aliases])
    return { columns, aliases }
  }))
  setGlobal('$__utils_csv_readObjectsStream_next', new ivm.Reference(async (id) => {
    const entry = streams.get(id)
    if (!entry) throw new Error(`Invalid csv read objects stream ID: ${id}`)
    const { value, done } = await entry.iter.next()
    if (done) {
      streams.delete(id)
      return null
    }
    return value
  }))
  setGlobal('$__utils_csv_writeStream', new ivm.Reference(async (relPath, opts) => {
    const ref = utils.csv.writeStreamRef(relPath, opts)
    const id = nextStreamId++
    streams.set(id, ref)
    return id
  }))
  setGlobal('$__utils_csv_writeStream_write', new ivm.Reference(async (id, row) => {
    const ref = streams.get(id)
    if (!ref) throw new Error(`Invalid csv write stream ID: ${id}`)
    await ref.write(row)
  }))
  setGlobal('$__utils_csv_writeStream_close', new ivm.Reference(async (id) => {
    const ref = streams.get(id)
    if (!ref) throw new Error(`Invalid csv write stream ID: ${id}`)
    await ref.close()
    streams.delete(id)
  }))
  setGlobal('$__utils_csv_writeObjectsStream', new ivm.Reference(async (relPath, opts) => {
    const ref = utils.csv.writeObjectsStreamRef(relPath, opts)
    const id = nextStreamId++
    streams.set(id, ref)
    return id
  }))
  setGlobal('$__utils_csv_writeObjectsStream_write', new ivm.Reference(async (id, record) => {
    const ref = streams.get(id)
    if (!ref) throw new Error(`Invalid csv write objects stream ID: ${id}`)
    await ref.write(record)
  }))
  setGlobal('$__utils_csv_writeObjectsStream_close', new ivm.Reference(async (id) => {
    const ref = streams.get(id)
    if (!ref) throw new Error(`Invalid csv write objects stream ID: ${id}`)
    await ref.close()
    streams.delete(id)
  }))

  // The host's own signal for one held inside the isolate, or null when the request has none.
  const signalFrom = async (signalListenerRef) => {
    if (!signalListenerRef) return null
    const ctrl = new AbortController()
    await signalListenerRef.apply(undefined, [new ivm.Reference(() => ctrl.abort())], { arguments: { reference: true } })
    return ctrl.signal
  }
  setGlobal('$__utils_http_fetch', new ivm.Reference(async (urlRef, optsRef, onChunk, onEnd, onError, signalListenerRef) => {
    const url  = urlRef.copySync()
    const opts = optsRef.copySync()
    let body = opts?.body
    let headers = opts?.headers ? { ...opts.headers } : {}
    if (body && typeof body === 'object' && body.type === 'FormData') {
      const fd = new FormData()
      for (const part of body.parts) {
        const value = part.value && typeof part.value === 'object' && part.value.type === 'Buffer'
          ? new Blob([new Uint8Array(part.value.data)], { type: part.value.contentType ?? 'application/octet-stream' })
          : part.value
        if (part.filename) fd.append(part.name, value, part.filename)
        else fd.append(part.name, value)
      }
      body = fd
      delete headers['content-type']
    } else if (Array.isArray(body)) {
      body = body.map(entry => {
        if (entry.value && typeof entry.value === 'object' && entry.value.type === 'Buffer') {
          return { ...entry, value: new Uint8Array(entry.value.data) }
        }
        return entry
      })
    } else if (body && typeof body === 'object' && body.type === 'Buffer') {
      body = new Uint8Array(body.data)
    }
    const signal = await signalFrom(signalListenerRef)
    try {
      const res = await utils.http.fetch(url, { ...opts, headers, body, signal })
      const headerPairs = typeof res.headers?.entries === 'function'
        ? [...res.headers.entries()]
        : Object.entries(res.headers ?? {})
      await onChunk.apply(undefined, [null, { ok: res.ok, status: res.status, statusText: res.statusText, headers: headerPairs }], {
        arguments: { copy: true }, result: { promise: true }
      })
      // A 204, 205 or 304 response, or a HEAD request, has a null body.
      if (res.body) {
        for await (const chunk of res.body) {
          await onChunk.apply(undefined, [chunk, null], { arguments: { copy: true }, result: { promise: true } })
        }
      }
      await onEnd.apply(undefined, [], { result: { promise: true } })
    } catch (err) {
      await onError.apply(undefined, [err.message], { arguments: { copy: true }, result: { promise: true } })
    }
  }))
  setGlobal('$__utils_http_body_reader', new ivm.Reference(async (urlRef, optsRef, pullChunk, onChunk, onEnd, onError, signalListenerRef) => {
    const url = typeof urlRef === 'object' && urlRef.copySync ? urlRef.copySync() : urlRef
    const opts = typeof optsRef === 'object' && optsRef.copySync ? optsRef.copySync() : optsRef
    const { Readable } = await import('node:stream')
    let done = false
    const nodeReadable = new Readable({
      async read() {
        if (done) { this.push(null); return }
        try {
          const ab = await pullChunk.apply(undefined, [], { result: { promise: true, copy: true } })
          if (ab === null) {
            done = true
            this.push(null)
          } else {
            this.emit('progress')
            this.push(Buffer.from(new Uint8Array(ab)))
          }
        } catch (err) {
          this.destroy(err)
        }
      }
    })
    try {
      const signal = await signalFrom(signalListenerRef)
      const res = await utils.http.fetch(url, { ...opts, duplex: 'half', body: nodeReadable, signal })
      const headerPairs = typeof res.headers?.entries === 'function'
        ? [...res.headers.entries()]
        : Object.entries(res.headers ?? {})
      await onChunk.apply(undefined, [null, { ok: res.ok, status: res.status, statusText: res.statusText, headers: headerPairs }], {
        arguments: { copy: true }, result: { promise: true }
      })
      for await (const chunk of res.body) {
        await onChunk.apply(undefined, [chunk, null], { arguments: { copy: true }, result: { promise: true } })
      }
      await onEnd.apply(undefined, [], { result: { promise: true } })
    } catch (err) {
      await onError.apply(undefined, [err.message], { arguments: { copy: true }, result: { promise: true } })
    }
  }))
  setGlobal('$__utils_env_read', new ivm.Reference(async (key, fallback) => {
    const result = utils.env.read(key, fallback)
    return result !== undefined ? result : null
  }))
  setGlobal('$__utils_env_has', new ivm.Reference(async (key) => {
    return utils.env.has(key)
  }))
  setGlobal('$__utils_archive_unzip', new ivm.Reference(async (source, dest) => {
    await utils.archive.unzip(source, dest)
  }))
  setGlobal('$__utils_archive_zip', new ivm.Reference(async (source, dest) => {
    await utils.archive.zip(source, dest)
  }))
  setGlobal('$__utils_archive_untar', new ivm.Reference(async (source, dest, opts) => {
    await utils.archive.untar(source, dest, opts)
  }))
  setGlobal('$__utils_archive_tar', new ivm.Reference(async (source, dest, opts) => {
    await utils.archive.tar(source, dest, opts)
  }))

  const cacheHandles    = new Map()
  let   nextCacheHandle = 0

  setGlobal('$__utils_cache_open', new ivm.Reference(async (location, name) => {
    const handle = await utils.cache.openHandle(location, name ?? 'default')
    const id = String(nextCacheHandle++)
    cacheHandles.set(id, handle)
    return id
  }))
  setGlobal('$__utils_cache_set', new ivm.Reference(async (id, key, value, ttl) => {
    const handle = cacheHandles.get(id)
    if (!handle) throw new Error(`Invalid cache handle: ${id}`)
    await handle.set(key, value, ttl !== null ? Number(ttl) : null)
  }))
  setGlobal('$__utils_cache_get', new ivm.Reference(async (id, key) => {
    const handle = cacheHandles.get(id)
    if (!handle) throw new Error(`Invalid cache handle: ${id}`)
    const value = await handle.get(key)
    return value !== null ? value : null
  }))
  setGlobal('$__utils_cache_delete', new ivm.Reference(async (id, key) => {
    const handle = cacheHandles.get(id)
    if (!handle) throw new Error(`Invalid cache handle: ${id}`)
    await handle.delete(key)
  }))
  setGlobal('$__utils_cache_clear', new ivm.Reference(async (id) => {
    const handle = cacheHandles.get(id)
    if (!handle) throw new Error(`Invalid cache handle: ${id}`)
    await handle.clear()
  }))
  setGlobal('$__utils_cache_has', new ivm.Reference(async (id, key) => {
    const handle = cacheHandles.get(id)
    if (!handle) throw new Error(`Invalid cache handle: ${id}`)
    return handle.has(key)
  }))

  const sqliteHandles    = new Map()
  let   nextSqliteHandle = 0

  setGlobal('$__utils_sqlite_open', asyncRef(async (location, name) => {
    const handle = await utils.sqlite.openHandle(location, name ?? 'default')
    const id = String(nextSqliteHandle++)
    sqliteHandles.set(id, handle)
    return id
  }))
  setGlobal('$__utils_sqlite_query', new ivm.Reference(async (id, sql, params) => {
    const handle = sqliteHandles.get(id)
    if (!handle) throw new Error(`Invalid sqlite handle: ${id}`)
    try { return handle.query(sql, params || []) } catch (e) { return Promise.reject(e) }
  }))
  setGlobal('$__utils_sqlite_get', new ivm.Reference(async (id, sql, params) => {
    const handle = sqliteHandles.get(id)
    if (!handle) throw new Error(`Invalid sqlite handle: ${id}`)
    try {
      const row = handle.get(sql, params || [])
      return row !== null ? row : null
    } catch (e) { return Promise.reject(e) }
  }))
  setGlobal('$__utils_sqlite_exec', new ivm.Reference(async (id, sql, params) => {
    const handle = sqliteHandles.get(id)
    if (!handle) throw new Error(`Invalid sqlite handle: ${id}`)
    try { return handle.exec(sql, params || []) } catch (e) { return Promise.reject(e) }
  }))
  setGlobal('$__utils_sqlite_run', new ivm.Reference(async (id, sql) => {
    const handle = sqliteHandles.get(id)
    if (!handle) throw new Error(`Invalid sqlite handle: ${id}`)
    try { handle.run(sql) } catch (e) { return Promise.reject(e) }
  }))
  setGlobal('$__utils_sqlite_close', new ivm.Reference(async (id) => {
    const handle = sqliteHandles.get(id)
    if (!handle) return
    handle.close()
    sqliteHandles.delete(id)
  }))

  setGlobal('$__utils_ws_client', new ivm.Reference((url, options) => {
    return utils.ws.client(url, options)
  }))
  setGlobal('$__utils_ws_on', new ivm.Reference((sessionIdRef, eventRef, callbackRef) => {
    const sessionId = sessionIdRef.copySync()
    const event = eventRef.copySync()
    utils.ws._getSession(sessionId).setHandler(event, callbackRef)
  }))
  setGlobal('$__utils_ws_open', new ivm.Reference(async (sessionId) => {
    await utils.ws._getSession(sessionId).open()
  }))
  setGlobal('$__utils_ws_send_text', new ivm.Reference(async (sessionId, message) => {
    await utils.ws._getSession(sessionId).sendText(message)
  }))
  setGlobal('$__utils_ws_send_binary', new ivm.Reference(async (sessionId, arrayBuffer, byteOffset, byteLength) => {
    await utils.ws._getSession(sessionId).sendBinary(arrayBuffer, byteOffset, byteLength)
  }))
  setGlobal('$__utils_ws_close', new ivm.Reference(async (sessionId) => {
    return utils.ws._getSession(sessionId).close()
  }))
  setGlobal('$__utils_ws_closed', new ivm.Reference(async (sessionId) => {
    return utils.ws._getSession(sessionId).closedPromise
  }))

  setGlobal('$__utils_http_server_create', new ivm.Reference((port, opts) => {
    return utils.http.server(port, opts)
  }))
  setGlobal('$__utils_http_server_set_handler', new ivm.Reference(async (idRef, handlerRef) => {
    const id = typeof idRef === 'object' && idRef !== null && typeof idRef.copySync === 'function' ? idRef.copySync() : idRef
    utils.http._getServerSession(id).setHandler(handlerRef)
  }))
  setGlobal('$__utils_http_server_open', new ivm.Reference(async (idRef) => {
    const id = typeof idRef === 'object' && idRef !== null && typeof idRef.copySync === 'function' ? idRef.copySync() : idRef
    await utils.http._getServerSession(id).open()
    return utils.http._getServerSession(id).port
  }))
  setGlobal('$__utils_http_server_close', new ivm.Reference(async (idRef) => {
    const id = typeof idRef === 'object' && idRef !== null && typeof idRef.copySync === 'function' ? idRef.copySync() : idRef
    await utils.http._getServerSession(id).close()
  }))
  setGlobal('$__utils_http_server_closed', new ivm.Reference(async (idRef) => {
    const id = typeof idRef === 'object' && idRef !== null && typeof idRef.copySync === 'function' ? idRef.copySync() : idRef
    await utils.http._getServerSession(id).closed()
  }))
  setGlobal('$__utils_http_server_request_closed', new ivm.Reference(async (idRef, reqIdRef) => {
    const id = typeof idRef === 'object' && idRef !== null && typeof idRef.copySync === 'function' ? idRef.copySync() : idRef
    const reqId = typeof reqIdRef === 'object' && reqIdRef !== null && typeof reqIdRef.copySync === 'function' ? reqIdRef.copySync() : reqIdRef
    const session = utils.http._getServerSession(id)
    const abort = session.getRequestAbort(reqId)
    if (!abort) return
    return new Promise(resolve => abort.signal.addEventListener('abort', resolve))
  }))

  setGlobal('$__utils_ws_server_create', new ivm.Reference((portOrHttpId, opts, isHttpSession) => {
    const portOrSession = isHttpSession ? utils.http._getServerSession(portOrHttpId) : portOrHttpId
    return utils.ws.server(portOrSession, opts)
  }))
  setGlobal('$__utils_ws_server_set_connection_handler', new ivm.Reference(async (idRef, handlerRef) => {
    const id = typeof idRef === 'object' && idRef !== null && typeof idRef.copySync === 'function' ? idRef.copySync() : idRef
    utils.ws._getWsServerSession(id).setConnectionHandler(handlerRef)
  }))
  setGlobal('$__utils_ws_server_set_error_handler', new ivm.Reference(async (idRef, handlerRef) => {
    const id = typeof idRef === 'object' && idRef !== null && typeof idRef.copySync === 'function' ? idRef.copySync() : idRef
    utils.ws._getWsServerSession(id).setErrorHandler(handlerRef)
  }))
  setGlobal('$__utils_ws_server_open', new ivm.Reference(async (id) => {
    await utils.ws._getWsServerSession(id).open()
    return utils.ws._getWsServerSession(id).port
  }))
  setGlobal('$__utils_ws_server_close', new ivm.Reference(async (id) => {
    await utils.ws._getWsServerSession(id).close()
  }))
  setGlobal('$__utils_ws_server_closed', new ivm.Reference(async (id) => {
    await utils.ws._getWsServerSession(id).closed()
  }))
  setGlobal('$__utils_ws_server_conn_on', new ivm.Reference(async (connIdRef, eventRef, handlerRef) => {
    const connId = typeof connIdRef === 'object' && connIdRef !== null && typeof connIdRef.copySync === 'function' ? connIdRef.copySync() : connIdRef
    const event = typeof eventRef === 'object' && eventRef !== null && typeof eventRef.copySync === 'function' ? eventRef.copySync() : eventRef
    utils.ws._getWsServerConn(connId).setHandler(event, handlerRef)
  }))
  setGlobal('$__utils_ws_server_conn_send_text', new ivm.Reference(async (connId, msg) => {
    await utils.ws._getWsServerConn(connId).sendText(msg)
  }))
  setGlobal('$__utils_ws_server_conn_send_binary', new ivm.Reference(async (connId, ab, byteOffset, byteLength) => {
    await utils.ws._getWsServerConn(connId).sendBinary(ab, byteOffset, byteLength)
  }))
  setGlobal('$__utils_ws_server_conn_close', new ivm.Reference(async (connId, code, reason) => {
    return utils.ws._getWsServerConn(connId).close(code, reason)
  }))
  setGlobal('$__utils_ws_server_conn_closed', new ivm.Reference(async (connId) => {
    return utils.ws._getWsServerConn(connId).closed()
  }))

  const dbHandles = new Map()
  let nextDbHandle = 0

  setGlobal('$__utils_db_connect', new ivm.Reference(async (connectionString) => {
    const handle = await utils.db.connect(connectionString)
    const id = String(nextDbHandle++)
    dbHandles.set(id, handle)
    return id
  }))
  setGlobal('$__utils_db_query', new ivm.Reference(async (id, sql, params) => {
    const handle = dbHandles.get(id)
    if (!handle) throw new Error(`Invalid db handle: ${id}`)
    return handle.query(sql, params || [])
  }))
  setGlobal('$__utils_db_get', new ivm.Reference(async (id, sql, params) => {
    const handle = dbHandles.get(id)
    if (!handle) throw new Error(`Invalid db handle: ${id}`)
    const row = await handle.get(sql, params || [])
    return row !== null ? row : null
  }))
  setGlobal('$__utils_db_exec', new ivm.Reference(async (id, sql, params) => {
    const handle = dbHandles.get(id)
    if (!handle) throw new Error(`Invalid db handle: ${id}`)
    return handle.exec(sql, params || [])
  }))
  setGlobal('$__utils_db_close', new ivm.Reference(async (id) => {
    const handle = dbHandles.get(id)
    if (!handle) return
    await handle.close()
    dbHandles.delete(id)
  }))

  setGlobal('$__utils_crypt_hash', new ivm.Reference((algorithm, data) => {
    return hash(algorithm, data)
  }))
  setGlobal('$__utils_crypt_hash_hex', new ivm.Reference((algorithm, data) => {
    return hashAsHex(algorithm, data)
  }))
  setGlobal('$__utils_crypt_hash_base64', new ivm.Reference((algorithm, data) => {
    return hashAsBase64(algorithm, data)
  }))
  setGlobal('$__utils_crypt_uuid', new ivm.Reference(cryptoUuid))
  setGlobal('$__utils_crypt_random_hex', new ivm.Reference(cryptoHex))
  setGlobal('$__utils_crypt_random_base64', new ivm.Reference(cryptoBase64))
  setGlobal('$__utils_crypt_random_bytes', new ivm.Reference((size) => {
    return randomBytesFn(size)
  }))
  
  setGlobal('$__utils_crypt_hmac', new ivm.Reference((algorithm, key, data) => {
    return hmac(algorithm, key, data)
  }))
  setGlobal('$__utils_crypt_hmac_hex', new ivm.Reference((algorithm, key, data) => {
    return hmacAsHex(algorithm, key, data)
  }))
  setGlobal('$__utils_crypt_hmac_base64', new ivm.Reference((algorithm, key, data) => {
    return hmacAsBase64(algorithm, key, data)
  }))

  setGlobal('$__utils_crypt_encrypt', new ivm.Reference((algorithm, key, iv, data) => {
    return encrypt(algorithm, key, iv, data)
  }))

  setGlobal('$__utils_crypt_decrypt', new ivm.Reference((algorithm, key, iv, ciphertext) => {
    return decrypt(algorithm, key, iv, ciphertext)
  }))

  // Streaming Cryptography Host Bridges
  const hashStates = new Map()
  let nextHashId = 1
  setGlobal('$__utils_crypt_hash_init', new ivm.Reference(async (algorithm) => {
    const { createHash } = await import('node:crypto')
    const h = createHash(algorithm)
    const id = nextHashId++
    hashStates.set(id, h)
    return id
  }))
  setGlobal('$__utils_crypt_hash_update', new ivm.Reference((id, arrayBuffer) => {
    const h = hashStates.get(id)
    if (!h) throw new Error(`Invalid hash stream ID: ${id}`)
    h.update(Buffer.from(arrayBuffer))
  }))
  setGlobal('$__utils_crypt_hash_digest', new ivm.Reference((id) => {
    const h = hashStates.get(id)
    if (!h) throw new Error(`Invalid hash stream ID: ${id}`)
    const digest = h.digest()
    hashStates.delete(id)
    const copy = new Uint8Array(digest.length)
    copy.set(digest)
    return copy.buffer
  }))

  const cipherStates = new Map()
  let nextCipherId = 1
  setGlobal('$__utils_crypt_cipher_init', new ivm.Reference(async (algorithm, keyRef, ivRef, isEncrypt) => {
    const { createCipheriv, createDecipheriv } = await import('node:crypto')
    const key = Buffer.from(keyRef)
    const iv = Buffer.from(ivRef)
    const id = nextCipherId++
    
    let cipher
    let state = { algorithm, key, iv, isEncrypt, bufferedBytes: Buffer.alloc(0) }
    if (isEncrypt) {
      cipher = createCipheriv(algorithm, key, iv)
    } else {
      cipher = createDecipheriv(algorithm, key, iv)
    }
    state.cipher = cipher
    cipherStates.set(id, state)
    return id
  }))
  setGlobal('$__utils_crypt_cipher_update', new ivm.Reference((id, arrayBuffer) => {
    const state = cipherStates.get(id)
    if (!state) throw new Error(`Invalid cipher stream ID: ${id}`)
    const chunk = Buffer.from(arrayBuffer)
    
    if (state.isEncrypt) {
      const out = state.cipher.update(chunk)
      if (out.length === 0) return null
      const copy = new Uint8Array(out.length)
      copy.set(out)
      return copy.buffer
    } else {
      if (state.algorithm.includes('gcm')) {
        const total = Buffer.concat([state.bufferedBytes, chunk])
        if (total.length <= 16) {
          state.bufferedBytes = total
          return null
        }
        const toDecrypt = total.subarray(0, total.length - 16)
        state.bufferedBytes = total.subarray(total.length - 16)
        const out = state.cipher.update(toDecrypt)
        if (out.length === 0) return null
        const copy = new Uint8Array(out.length)
        copy.set(out)
        return copy.buffer
      } else {
        const out = state.cipher.update(chunk)
        if (out.length === 0) return null
        const copy = new Uint8Array(out.length)
        copy.set(out)
        return copy.buffer
      }
    }
  }))
  setGlobal('$__utils_crypt_cipher_final', new ivm.Reference((id) => {
    const state = cipherStates.get(id)
    if (!state) throw new Error(`Invalid cipher stream ID: ${id}`)
    
    let finalParts = []
    if (!state.isEncrypt && state.algorithm.includes('gcm')) {
      if (state.bufferedBytes.length < 16) {
        throw new Error('Streaming GCM Decrypt: Ciphertext too short to contain auth tag')
      }
      state.cipher.setAuthTag(state.bufferedBytes)
    }
    
    finalParts.push(state.cipher.final())
    
    if (state.isEncrypt && state.algorithm.includes('gcm')) {
      finalParts.push(state.cipher.getAuthTag())
    }
    
    cipherStates.delete(id)
    const merged = Buffer.concat(finalParts)
    if (merged.length === 0) return null
    const copy = new Uint8Array(merged.length)
    copy.set(merged)
    return copy.buffer
  }))

  // Streaming Archive Host Bridges
  setGlobal('$__utils_archive_zipStream', new ivm.Reference(async (source) => {
    const stream = utils.archive.zipStream(source)
    const iter = stream[Symbol.asyncIterator]()
    const id = nextStreamId++
    streams.set(id, iter)
    return id
  }))
  setGlobal('$__utils_archive_tarStream', new ivm.Reference(async (source, optsRef) => {
    const opts = optsRef ? optsRef.copySync() : undefined
    const stream = await utils.archive.tarStream(source, opts)
    const iter = stream[Symbol.asyncIterator]()
    const id = nextStreamId++
    streams.set(id, iter)
    return id
  }))
  setGlobal('$__utils_archive_unzipStream', new ivm.Reference(async (dest) => {
    const writeStream = utils.archive.unzipStream(dest)
    const id = nextStreamId++
    streams.set(id, writeStream)
    return id
  }))
  setGlobal('$__utils_archive_untarStream', new ivm.Reference(async (dest, optsRef) => {
    const opts = optsRef ? optsRef.copySync() : undefined
    const writeStream = await utils.archive.untarStream(dest, opts)
    const id = nextStreamId++
    streams.set(id, writeStream)
    return id
  }))

  setGlobal('$__performance_now', new ivm.Reference(() => performance.now()))
  setGlobal('$__vars', JSON.stringify(vars))
  setGlobal('$__os', JSON.stringify(createOsInfo()))
  setGlobal('$__stdin_is_tty', Boolean(utils.stdin?.isTTY))
  setGlobal('$__utils_stdin_read_bytes', new ivm.Reference(async (opts) => {
    const bytes = await utils.stdin.readBytes(opts)
    if (!bytes) return null
    const copy = new Uint8Array(bytes.length)
    copy.set(bytes)
    return copy.buffer
  }))
  setGlobal('$__projectDir', projectDir)
  setGlobal('$__rune_key',             runeContext?.key ?? null)
  setGlobal('$__rune_lifecycle',       runeContext?.lifecycle ?? 'run')
  setGlobal('$__rune_args_schema',     JSON.stringify(runeContext?.argsSchema ?? null))
  setGlobal('$__rune_commands_schema', JSON.stringify(runeContext?.commandsSchema ?? null))
  setGlobal('$__rune_runtime_context', JSON.stringify(runeContext?.runtime ?? {
    lifecycle: runeContext?.lifecycle ?? 'run',
    format: 'text',
    plain: false,
    isTTY: false,
  }))

  const [, mdMod, treeMod, utilsMod] = await Promise.all([
    Promise.all(setOps),
    compileStaticModule(isolate, 'md'),
    compileStaticModule(isolate, 'tree'),
    compileStaticModule(isolate, 'utils'),
  ])

  const noImports = (spec) => { throw new Error(`Unexpected import in pure util module: ${spec}`) }
  await mdMod.instantiate(context, noImports)
  await treeMod.instantiate(context, noImports)
  await utilsMod.instantiate(context, (spec) => {
    if (spec === 'crunes:md')   return mdMod
    if (spec === 'crunes:tree') return treeMod
    throw new Error(`Unexpected import in utils-bootstrap: ${spec}`)
  })

  await mdMod.evaluate()
  await treeMod.evaluate()
  await utilsMod.evaluate()  // sets globalThis.utils and exports named utils
  return utilsMod
}

async function injectConsole(isolate, context, onEvent) {
  const jail = context.global
  const consoleOps = onEvent
    ? [
        jail.set('$__utils_console_emit', new ivm.Reference((level, ...args) => {
          onEvent({ type: 'log', level, message: args.join(' ') })
        })),
        jail.set('$__utils_logger_emit', new ivm.Reference((level, message, meta) => {
          onEvent({ type: 'log', level, message, ...(meta != null ? { meta } : {}) })
        })),
      ]
    : [
        jail.set('$__utils_console_emit', new ivm.Reference((level, ...args) => {
          process.stderr.write(args.join(' ') + '\n')
        })),
        jail.set('$__utils_logger_emit', new ivm.Reference((level, message) => {
          process.stderr.write(`[${level}] ${message}\n`)
        })),
      ]

  const [, consoleMod] = await Promise.all([
    Promise.all(consoleOps),
    compileStaticModule(isolate, 'console'),
  ])
  await consoleMod.instantiate(context, (spec) => { throw new Error(`Unexpected import in console-bootstrap: ${spec}`) })
  await consoleMod.evaluate()
}

/**
 * Core isolation runner — runs any rune file inside a fresh V8 isolate.
 *
 * @param {string}   runeFile         - absolute path to the rune .js file
 * @param {object}   effective        - { allow: string[], deny: string[] }
 * @param {string[]} args             - rune arguments
 * @param {string}   projectDir       - project root (cwd for the rune)
 * @param {string}   [nodeModulesDir] - node_modules path for import resolution (plugin only)
 * @param {number}   [isolateMemoryMb]
 * @param {number}   [isolateTimeoutMs] - everything the rune does counts; without it only an endless loop is stopped
 */
export async function runRuneInIsolate(runeFile, effective, args, projectDir, {
  nodeModulesDir = null,
  pluginDeps = {},
  pluginDir = null,
  runeCallback = null,
  isolateMemoryMb = 128,
  isolateTimeoutMs = null,
  sections = null,
  vars = {},
  lifecycle = 'run',
  pluginId = null,
  runeKey = null,
  onEvent = null,
  instanceId = '1',
  runtime = null,
  // Set when another rune called this one in the same process: { signal } stops it with its caller.
  nested = null,
} = {}) {
  const wrappedOnEvent = onEvent ? (event) => onEvent({ ...event, instanceId, rune: runeKey }) : null
  const augmented = {
    allow: [...effective.allow, ...getAutoPermits({ pluginId, pluginDir })],
    deny: effective.deny,
  }
  if (!isRootless(projectDir)) {
    ensureProjectIdentity(projectDir)
      .then(({ id }) => upsertProject(id, projectDir))
      .catch(() => {})
  }
  const checkPermission = makePermissionChecker(augmented, { dir: projectDir, pluginId, pluginDir })
  const { utils, dispose } = createUtils(projectDir, checkPermission, pluginDir ?? null, augmented, vars, sections, pluginId, undefined, {
    allowStdin: lifecycle === 'run',
    // The caller's standard input is the caller's.
    stdin: nested ? Readable.from([]) : undefined,
  })

  if (isVerbose) console.error(`[crunes:debug] creating Isolate...`)
  const isolate = new ivm.Isolate({ memoryLimit: isolateMemoryMb })
  // The isolate's setTimeout sits on unref'd host timers so a leftover timer cannot hold
  // the process open after run() returns — which also means nothing holds it open while
  // run() awaits one. This handle keeps the process alive for exactly the lifecycle call.
  const keepAlive = setInterval(() => {}, 2 ** 30)
  let context
  let timedOut = false
  const execute = async () => {
    if (isVerbose) console.error(`[crunes:debug] creating Context...`)
    context = await isolate.createContext()

    if (isVerbose) console.error(`[crunes:debug] injecting $__hostRequire...`)
    await context.global.set('$__hostRequire', new ivm.Reference((spec) => {
      const msg = DENY_BUILTINS.get(spec) ?? `Sandbox escape blocked. Cannot require '${spec}' on host.`
      throw new Error(`PermissionError: ${msg}`)
    }))

    if (isVerbose) console.error(`[crunes:debug] injecting utils and console...`)
    let runeContext = { key: runeKey, lifecycle, argsSchema: null, commandsSchema: null, runtime }
    let cachedSchema
    if (lifecycle === 'run') {
      if (runeKey !== null) cachedSchema = await readSchemaCache(runeKey, 'args', runeFile, vars, projectDir)
      runeContext.argsSchema = cachedSchema ?? null
    }
    const [utilsMod, , , runeSrc] = await Promise.all([
      injectUtils(isolate, context, utils, runeCallback, vars, projectDir, checkPermission, sections, wrappedOnEvent, runeContext, isolateMemoryMb),
      injectConsole(isolate, context, wrappedOnEvent),
      pluginDir != null ? context.global.set('CRUNES_PLUGIN_ROOT', pluginDir) : Promise.resolve(),
      fs.readFile(runeFile, 'utf8'),
    ])
    assertNoDynamicImport(runeSrc, runeFile)
    const exportBinding = `\nif (typeof ${lifecycle} !== "undefined") globalThis.__crunes_target = ${lifecycle};\nif (typeof args !== "undefined") globalThis.__crunes_args = args;\nif (typeof dispose !== "undefined") globalThis.__crunes_dispose = dispose;\n`
    const patchedSrc = runeSrc + exportBinding
    if (isVerbose) console.error(`[crunes:debug] compiling Module...`)
    const runeMod    = await isolate.compileModule(patchedSrc, { filename: runeFile })

    const { resolve, register } = createModuleResolver(
      isolate,
      path.dirname(runeFile),
      nodeModulesDir ?? path.join(path.dirname(runeFile), 'node_modules'),
      pluginDeps,
      effective.allow,
      effective.deny,
      projectDir,
      pluginDir ?? null,
      new Map([['@utils', utilsMod]])
    )
    register(runeMod, runeFile)
    if (isVerbose) console.error(`[crunes:debug] instantiating Module...`)
    await runeMod.instantiate(context, resolve)
    
    if (isVerbose) console.error(`[crunes:debug] evaluating Module...`)
    await runeMod.evaluate()

    // Builtin proxy modules have now been evaluated — remove the host require bridge.
    if (isVerbose) console.error(`[crunes:debug] cleaning up $__hostRequire...`)
    await context.eval('delete globalThis.$__hostRequire')
    // Extract args schema from rune if it exports args(), then parse on host.
    // use(args) always receives a parsed args object; args._ holds data positionals (command tokens stripped), args.$raw holds the original array.
    let parsedArgs
    let schema = null
    if (await context.eval('typeof __crunes_args !== "undefined"')) {
      schema = await context.evalClosure(
        `return (async () => {
          const b = (() => {
            const opts = [], pos = [], exs = [], cmds = []
            const createBuilder = (subName, subDesc) => {
              const sOpts = [], sPos = [], sExs = [], sCmds = []
              const subBuilder = {
                option(flags, description, def) { sOpts.push({ flags, description, def }); return subBuilder },
                positional(spec, description)   { sPos.push({ spec, description }); return subBuilder },
                example(usage, description)     { sExs.push({ usage, description }); return subBuilder },
                command(name, description, callback) {
                  const nestedBuilder = createBuilder(name, description)
                  if (typeof callback === 'function') {
                    callback(nestedBuilder)
                  }
                  sCmds.push(nestedBuilder.build())
                  return subBuilder
                },
                build() { return { name: subName, description: subDesc, options: sOpts, positionals: sPos, examples: sExs, commands: sCmds } }
              }
              return subBuilder
            }
            const rootBuilder = {
              option(flags, description, def) { opts.push({ flags, description, def }); return rootBuilder },
              positional(spec, description)   { pos.push({ spec, description }); return rootBuilder },
              example(usage, description)     { exs.push({ usage, description }); return rootBuilder },
              command(name, description, callback) {
                const subBuilder = createBuilder(name, description)
                if (typeof callback === 'function') {
                  callback(subBuilder)
                }
                cmds.push(subBuilder.build())
                return rootBuilder
              },
              build() { return { options: opts, positionals: pos, examples: exs, commands: cmds } }
            }
            return rootBuilder
          })()
          const res = await __crunes_args(b)
          return (res && typeof res.build === 'function') ? res.build() : res
        })()`,
        [],
        { result: { promise: true, copy: true } }
      )
    }
    parsedArgs = parseArgs(args, schema)
    if (cachedSchema === undefined) {
      await context.evalClosure('globalThis.__crunes_setSchemas({ args: $0 })', [JSON.stringify(schema ?? null)])
      if (runeKey !== null) await writeSchemaCache(runeKey, 'args', runeFile, vars, schema ?? null, projectDir).catch(() => {})
    }

    if (!await runeMod.namespace.get(lifecycle, { reference: true })) {
      throw new Error(`Rune "${runeFile}" does not export a ${lifecycle}() function.`)
    }

    // Drive the async target call from inside the isolate.
    // __crunes_target and utils are globals set above.
    // context.eval with { promise: true } correctly awaits the async result.
    if (isVerbose) console.error(`[crunes:debug] extracting ${lifecycle}() result...`)
    const result = await context.evalClosure(
      `return (async () => {
        return await __crunes_target($0);
      })()`,
      [parsedArgs],
      { arguments: { copy: true }, result: { promise: true, copy: true } }
    )

    if (isVerbose) console.error(`[crunes:debug] parsing isolate result...`)
    return result
  }
  const runDisposeHook = async () => {
    if (!await context.eval('typeof __crunes_dispose !== "undefined"')) return
    await context.evalClosure(
      `return (async () => { await __crunes_dispose() })()`,
      [],
      { result: { promise: true, copy: true } }
    )
  }
  try {
    return await withTimeLimit(execute, {
      isolate,
      runeKey,
      limitMs: isolateTimeoutMs,
      busyMs: nested || process.env.CRUNES_NO_TIMEOUT ? null : DEFAULT_BUSY_LIMIT_MS,
      signal: nested?.signal,
    })
  } catch (err) {
    timedOut = err instanceof RuneTimeoutError || err instanceof RuneStoppedError
    throw err
  } finally {
    try {
      if (isVerbose) console.error(`[crunes:debug] disposing Isolate...`)
      await settledWithin(context && runDisposeHook(), timedOut ? CLEANUP_GRACE_MS : isolateTimeoutMs)
      const disposed = dispose({ killChildren: timedOut })
      if (timedOut) await settledWithin(disposed, STOP_GRACE_MS)
      else await disposed
      isolate.dispose()
    } finally {
      clearInterval(keepAlive)
    }
  }
}

/**
 * Run a plugin rune in isolation. Resolves the rune file from pluginDir/runes/<runeKey>.js.
 */
export async function runPluginRune(pluginDir, pluginCacheDir, runeKey, pluginJson, effective, args, projectDir, opts = {}) {
  const runeFile       = getPluginRunePath(pluginDir, runeKey, pluginJson)
  const nodeModulesDir = path.join(pluginCacheDir ?? pluginDir, 'node_modules')
  return runRuneInIsolate(runeFile, effective, args, projectDir, {
    nodeModulesDir,
    pluginDeps:       pluginJson.dependencies ?? {},
    pluginDir,
    pluginId:         pluginJson.name && pluginJson.version
                        ? `${pluginJson.name}@${pluginJson.version}`
                        : null,
    runeCallback:     opts.runeCallback ?? null,
    isolateMemoryMb:  opts.isolateMemoryMb,
    isolateTimeoutMs: opts.isolateTimeoutMs,
    sections:         opts.sections ?? null,
    vars:             opts.vars ?? {},
    lifecycle:        opts.lifecycle ?? 'run',
    runeKey,
    onEvent:          opts.onEvent ?? null,
    instanceId:       opts.instanceId ?? '1',
    runtime:          opts.runtime ?? null,
    nested:           opts.nested ?? null,
  })
}

/**
 * Boot a rune in a minimal isolate, call its args() export with an inline builder,
 * and return the JSON schema. Returns null if the rune has no args export.
 */
export async function getArgsSchema(runeFile, effective, projectDir, {
  nodeModulesDir = null,
  pluginDeps = {},
  pluginDir = null,
  isolateMemoryMb = 128,
  isolateTimeoutMs = 30_000,
  vars = {},
  runeKey = null,
} = {}) {
  if (runeKey !== null) {
    const cached = await readSchemaCache(runeKey, 'args', runeFile, vars, projectDir)
    if (cached !== undefined) return cached
  }
  const augmented = {
    allow: [...effective.allow, ...getAutoPermits({ pluginId: null, pluginDir })],
    deny: effective.deny,
  }
  const checkPermission = makePermissionChecker(augmented, { dir: projectDir })
  const { utils, dispose } = createUtils(projectDir, checkPermission, pluginDir ?? null, augmented, vars, null, null, undefined, { allowStdin: false })
  const isolate = new ivm.Isolate({ memoryLimit: isolateMemoryMb })
  try {
    const context = await isolate.createContext()
    await context.global.set('$__hostRequire', new ivm.Reference((spec) => {
      const msg = DENY_BUILTINS.get(spec) ?? `Sandbox escape blocked. Cannot require '${spec}' on host.`
      throw new Error(`PermissionError: ${msg}`)
    }))
    const utilsMod = await injectUtils(isolate, context, utils, null, vars, projectDir, checkPermission, null, null, null, isolateMemoryMb)
    await injectConsole(isolate, context, null)
    if (pluginDir != null) await context.global.set('CRUNES_PLUGIN_ROOT', pluginDir)

    const runeSrc = await fs.readFile(runeFile, 'utf8')
    assertNoDynamicImport(runeSrc, runeFile)
    const patchedSrc = runeSrc + '\nif (typeof args !== "undefined") globalThis.__crunes_args = args;\n'
    const runeMod = await isolate.compileModule(patchedSrc, { filename: runeFile })
    const { resolve, register } = createModuleResolver(
      isolate,
      path.dirname(runeFile),
      nodeModulesDir ?? path.join(path.dirname(runeFile), 'node_modules'),
      pluginDeps,
      effective.allow,
      effective.deny,
      projectDir,
      pluginDir ?? null,
      new Map([['@utils', utilsMod]])
    )
    register(runeMod, runeFile)
    await runeMod.instantiate(context, resolve)
    await runeMod.evaluate({ timeout: isolateTimeoutMs })
    await context.eval('delete globalThis.$__hostRequire')

    const hasArgsExport = await context.eval('typeof __crunes_args !== "undefined"')
    if (!hasArgsExport) {
      if (runeKey !== null) {
        await writeSchemaCache(runeKey, 'args', runeFile, vars, null, projectDir).catch(() => {})
      }
      return null
    }

    const schema = await context.evalClosure(
      `return (async () => {
        const b = (() => {
          const opts = [], pos = [], exs = [], cmds = []
          const createBuilder = (subName, subDesc) => {
            const sOpts = [], sPos = [], sExs = [], sCmds = []
            const subBuilder = {
              option(flags, description, def) { sOpts.push({ flags, description, def }); return subBuilder },
              positional(spec, description)   { sPos.push({ spec, description }); return subBuilder },
              example(usage, description)     { sExs.push({ usage, description }); return subBuilder },
              command(name, description, callback) {
                const nestedBuilder = createBuilder(name, description)
                if (typeof callback === 'function') {
                  callback(nestedBuilder)
                }
                sCmds.push(nestedBuilder.build())
                return subBuilder
              },
              build() { return { name: subName, description: subDesc, options: sOpts, positionals: sPos, examples: sExs, commands: sCmds } }
            }
            return subBuilder
          }
          const rootBuilder = {
            option(flags, description, def) { opts.push({ flags, description, def }); return rootBuilder },
            positional(spec, description)   { pos.push({ spec, description }); return rootBuilder },
            example(usage, description)     { exs.push({ usage, description }); return rootBuilder },
            command(name, description, callback) {
              const subBuilder = createBuilder(name, description)
              if (typeof callback === 'function') {
                callback(subBuilder)
              }
              cmds.push(subBuilder.build())
              return rootBuilder
            },
            build() { return { options: opts, positionals: pos, examples: exs, commands: cmds } }
          }
          return rootBuilder
        })()
        const res = await __crunes_args(b)
        return (res && typeof res.build === 'function') ? res.build() : res
      })()`,
      [],
      { timeout: isolateTimeoutMs, result: { promise: true, copy: true } }
    )
    if (runeKey !== null) {
      await writeSchemaCache(runeKey, 'args', runeFile, vars, schema, projectDir).catch(() => {})
    }
    return schema
  } finally {
    await dispose()
    isolate.dispose()
  }
}

export async function getReplSchema(runeFile, effective, args, projectDir, {
  nodeModulesDir = null,
  pluginDeps = {},
  pluginDir = null,
  isolateMemoryMb = 128,
  isolateTimeoutMs = 30_000,
  vars = {},
  runeKey = null,
} = {}) {
  if (runeKey !== null) {
    const cachedArgs = await readSchemaCache(runeKey, 'argsRepl', runeFile, vars, projectDir)
    const cachedCmds = await readSchemaCache(runeKey, 'commandsRepl', runeFile, vars, projectDir)
    if (cachedArgs !== undefined && cachedCmds !== undefined) {
      return { argsSchema: cachedArgs, commandsSchema: cachedCmds }
    }
  }
  const augmented = {
    allow: [...effective.allow, ...getAutoPermits({ pluginId: null, pluginDir })],
    deny: effective.deny,
  }
  const checkPermission = makePermissionChecker(augmented, { dir: projectDir })
  const { utils, dispose } = createUtils(projectDir, checkPermission, pluginDir ?? null, augmented, vars, null, null, undefined, { allowStdin: false })
  const isolate = new ivm.Isolate({ memoryLimit: isolateMemoryMb })
  try {
    const context = await isolate.createContext()
    await context.global.set('$__hostRequire', new ivm.Reference((spec) => {
      const msg = DENY_BUILTINS.get(spec) ?? `Sandbox escape blocked. Cannot require '${spec}' on host.`
      throw new Error(`PermissionError: ${msg}`)
    }))
    const utilsMod = await injectUtils(isolate, context, utils, null, vars, projectDir, checkPermission, null, null, null, isolateMemoryMb)
    await injectConsole(isolate, context, null)
    if (pluginDir != null) await context.global.set('CRUNES_PLUGIN_ROOT', pluginDir)

    const runeSrc = await fs.readFile(runeFile, 'utf8')
    assertNoDynamicImport(runeSrc, runeFile)
    const patchedSrc = runeSrc +
      '\nif (typeof argsRepl !== "undefined") globalThis.__crunes_argsRepl = argsRepl;\n' +
      '\nif (typeof commandsRepl !== "undefined") globalThis.__crunes_commandsRepl = commandsRepl;\n'
    const runeMod = await isolate.compileModule(patchedSrc, { filename: runeFile })
    const { resolve, register } = createModuleResolver(
      isolate,
      path.dirname(runeFile),
      nodeModulesDir ?? path.join(path.dirname(runeFile), 'node_modules'),
      pluginDeps,
      effective.allow,
      effective.deny,
      projectDir,
      pluginDir ?? null,
      new Map([['@utils', utilsMod]])
    )
    register(runeMod, runeFile)
    await runeMod.instantiate(context, resolve)
    await runeMod.evaluate({ timeout: isolateTimeoutMs })
    await context.eval('delete globalThis.$__hostRequire')

    // Extract argsRepl schema
    let argsSchema = null
    if (await context.eval('typeof __crunes_argsRepl !== "undefined"')) {
      argsSchema = await context.evalClosure(
        `return (async () => {
          const b = (() => {
            const opts = [], pos = [], exs = [], cmds = []
            const createBuilder = (subName, subDesc) => {
              const sOpts = [], sPos = [], sExs = [], sCmds = []
              const subBuilder = {
                option(flags, description, def) { sOpts.push({ flags, description, def }); return subBuilder },
                positional(spec, description)   { sPos.push({ spec, description }); return subBuilder },
                example(usage, description)     { sExs.push({ usage, description }); return subBuilder },
                command(name, description, callback) {
                  const nestedBuilder = createBuilder(name, description)
                  if (typeof callback === 'function') callback(nestedBuilder)
                  sCmds.push(nestedBuilder.build())
                  return subBuilder
                },
                build() { return { name: subName, description: subDesc, options: sOpts, positionals: sPos, examples: sExs, commands: sCmds } }
              }
              return subBuilder
            }
            const rootBuilder = {
              option(flags, description, def) { opts.push({ flags, description, def }); return rootBuilder },
              positional(spec, description)   { pos.push({ spec, description }); return rootBuilder },
              example(usage, description)     { exs.push({ usage, description }); return rootBuilder },
              command(name, description, callback) {
                const subBuilder = createBuilder(name, description)
                if (typeof callback === 'function') callback(subBuilder)
                cmds.push(subBuilder.build())
                return rootBuilder
              },
              build() { return { options: opts, positionals: pos, examples: exs, commands: cmds } }
            }
            return rootBuilder
          })()
          const res = await __crunes_argsRepl(b)
          return (res && typeof res.build === 'function') ? res.build() : res
        })()`,
        [],
        { timeout: isolateTimeoutMs, result: { promise: true, copy: true } }
      )
    }

    // Extract commandsRepl schema (root .option/.positional/.example are no-ops)
    let commandsSchema = null
    if (await context.eval('typeof __crunes_commandsRepl !== "undefined"')) {
      commandsSchema = await context.evalClosure(
        `return (async () => {
          const b = (() => {
            const cmds = []
            const createBuilder = (subName, subDesc) => {
              const sOpts = [], sPos = [], sExs = [], sCmds = []
              const subBuilder = {
                option(flags, description, def) { sOpts.push({ flags, description, def }); return subBuilder },
                positional(spec, description)   { sPos.push({ spec, description }); return subBuilder },
                example(usage, description)     { sExs.push({ usage, description }); return subBuilder },
                command(name, description, callback) {
                  const nestedBuilder = createBuilder(name, description)
                  if (typeof callback === 'function') callback(nestedBuilder)
                  sCmds.push(nestedBuilder.build())
                  return subBuilder
                },
                build() { return { name: subName, description: subDesc, options: sOpts, positionals: sPos, examples: sExs, commands: sCmds } }
              }
              return subBuilder
            }
            const rootBuilder = {
              option() { return rootBuilder },
              positional() { return rootBuilder },
              example() { return rootBuilder },
              command(name, description, callback) {
                const subBuilder = createBuilder(name, description)
                if (typeof callback === 'function') callback(subBuilder)
                cmds.push(subBuilder.build())
                return rootBuilder
              },
              build() { return { commands: cmds } }
            }
            return rootBuilder
          })()
          const res = await __crunes_commandsRepl(b)
          return (res && typeof res.build === 'function') ? res.build() : res
        })()`,
        [],
        { timeout: isolateTimeoutMs, result: { promise: true, copy: true } }
      )
    }

    if (runeKey !== null) {
      await Promise.all([
        writeSchemaCache(runeKey, 'argsRepl', runeFile, vars, argsSchema, projectDir).catch(() => {}),
        writeSchemaCache(runeKey, 'commandsRepl', runeFile, vars, commandsSchema, projectDir).catch(() => {}),
      ])
    }
    return { argsSchema, commandsSchema }
  } finally {
    await dispose()
    isolate.dispose()
  }
}

/**
 * Compute effective permissions and run a plugin rune. Convenience wrapper for core.js.
 */
export async function executePluginRune({ pluginDir, pluginCacheDir, runeKey, pluginJson, projectPerms, projectVars = {}, args, projectDir, opts, runeCallback, sections, lifecycle = 'run', onEvent = null, instanceId = '1', runtime = null, nested = null }) {
  const runePerms     = scopedPermissions(pluginJson.runes[runeKey]) ?? {}
  const at            = `runes["${runeKey}"]`
  const effectiveVars = expandVars(overlay(pluginJson.runes[runeKey]?.vars, projectVars, `${at}.vars`), { where: at })
  const effective     = computeEffectivePermissions(runePerms, projectPerms, lifecycle, effectiveVars)
  return runPluginRune(pluginDir, pluginCacheDir, runeKey, pluginJson, effective, args, projectDir, {
    ...opts,
    runeCallback,
    sections,
    vars: effectiveVars,
    lifecycle,
    runeKey,
    onEvent,
    instanceId,
    runtime,
    nested,
  })
}

/**
 * Boot a rune isolate for interactive REPL use. The isolate stays alive
 * across calls. Returns { step, dispose }.
 *
 * step(input)  — calls repl(parsedArgs, input) inside the isolate,
 *                collects onEvent events, returns the raw return value.
 * dispose()    — tears down the isolate and cleans up utils resources.
 */
export async function runRuneInRepl(runeFile, effective, args, projectDir, {
  nodeModulesDir = null,
  pluginDeps = {},
  pluginDir = null,
  isolateMemoryMb = 128,
  vars = {},
  pluginId = null,
  runeKey = null,
  onEvent = null,
  instanceId = '1',
  runtime = null,
} = {}) {
  const wrappedOnEvent = onEvent ? (event) => onEvent({ ...event, instanceId, rune: runeKey }) : null
  const augmented = {
    allow: [...effective.allow, ...getAutoPermits({ pluginId, pluginDir })],
    deny: effective.deny,
  }
  if (!isRootless(projectDir)) {
    ensureProjectIdentity(projectDir)
      .then(({ id }) => upsertProject(id, projectDir))
      .catch(() => {})
  }
  const checkPermission = makePermissionChecker(augmented, { dir: projectDir, pluginId, pluginDir })
  const { utils, dispose: disposeUtils } = createUtils(projectDir, checkPermission, pluginDir ?? null, augmented, vars, null, pluginId, undefined, { allowStdin: false })

  const isolate = new ivm.Isolate({ memoryLimit: isolateMemoryMb })
  try {
    return await bootRepl({
      isolate, utils, disposeUtils, checkPermission, wrappedOnEvent,
      runeFile, effective, args, projectDir, nodeModulesDir, pluginDeps, pluginDir, isolateMemoryMb, vars, runeKey, runtime,
    })
  } catch (err) {
    await disposeUtils({ killChildren: true }).catch(() => {})
    if (!isolate.isDisposed) isolate.dispose()
    throw err
  }
}

async function bootRepl({
  isolate, utils, disposeUtils, checkPermission, wrappedOnEvent,
  runeFile, effective, args, projectDir, nodeModulesDir, pluginDeps, pluginDir, isolateMemoryMb, vars, runeKey, runtime,
}) {
  const context = await isolate.createContext()

  await context.global.set('$__hostRequire', new ivm.Reference((spec) => {
    const msg = DENY_BUILTINS.get(spec) ?? `Sandbox escape blocked. Cannot require '${spec}' on host.`
    throw new Error(`PermissionError: ${msg}`)
  }))

  let runeContext = { key: runeKey, lifecycle: 'repl', argsSchema: null, commandsSchema: null, runtime }
  const readCached = type => runeKey === null ? undefined : readSchemaCache(runeKey, type, runeFile, vars, projectDir)
  const cachedArgs = await readCached('argsRepl')
  const cachedCommands = await readCached('commandsRepl')
  runeContext.argsSchema = cachedArgs ?? null
  runeContext.commandsSchema = cachedCommands ?? null
  // On a rune's first session nothing is cached: help learns each schema as it is read below.
  const learnSchema = async (type, name, schema) => {
    await context.evalClosure('globalThis.__crunes_setSchemas({ [$0]: $1 })', [name, JSON.stringify(schema ?? null)])
    if (runeKey !== null) await writeSchemaCache(runeKey, type, runeFile, vars, schema ?? null, projectDir).catch(() => {})
  }

  const utilsMod = await injectUtils(isolate, context, utils, null, vars, projectDir, checkPermission, null, wrappedOnEvent, runeContext, isolateMemoryMb)
  await injectConsole(isolate, context, wrappedOnEvent)

  if (pluginDir != null) await context.global.set('CRUNES_PLUGIN_ROOT', pluginDir)

  const runeSrc = await fs.readFile(runeFile, 'utf8')
  assertNoDynamicImport(runeSrc, runeFile)
  const patchedSrc = runeSrc +
    '\nif (typeof repl !== "undefined") globalThis.__crunes_repl = repl;\n' +
    '\nif (typeof argsRepl !== "undefined") globalThis.__crunes_argsRepl = argsRepl;\n' +
    '\nif (typeof inputRepl !== "undefined") globalThis.__crunes_inputRepl = inputRepl;\n' +
    '\nif (typeof bannerRepl !== "undefined") globalThis.__crunes_bannerRepl = bannerRepl;\n' +
    '\nif (typeof commandsRepl !== "undefined") globalThis.__crunes_commandsRepl = commandsRepl;\n' +
    '\nif (typeof completeInputRepl !== "undefined") globalThis.__crunes_completeInputRepl = completeInputRepl;\n' +
    '\nif (typeof disposeRepl !== "undefined") globalThis.__crunes_disposeRepl = disposeRepl;\n'

  const runeMod = await isolate.compileModule(patchedSrc, { filename: runeFile })
  const { resolve, register } = createModuleResolver(
    isolate,
    path.dirname(runeFile),
    nodeModulesDir ?? path.join(path.dirname(runeFile), 'node_modules'),
    pluginDeps,
    effective.allow,
    effective.deny,
    projectDir,
    pluginDir ?? null,
    new Map([['@utils', utilsMod]])
  )
  register(runeMod, runeFile)
  await runeMod.instantiate(context, resolve)
  await runeMod.evaluate()
  await context.eval('delete globalThis.$__hostRequire')

  const hasRunRepl   = await context.eval('typeof __crunes_repl !== "undefined"')
  const hasInputRepl = await context.eval('typeof __crunes_inputRepl !== "undefined"')
  if (!hasRunRepl && !hasInputRepl) {
    throw new Error(`Rune "${runeFile}" must export repl() or inputRepl() (or both).`)
  }

  // Parse argsRepl schema if exported, else no schema
  let argsSchema = null
  if (await context.eval('typeof __crunes_argsRepl !== "undefined"')) {
    argsSchema = await context.evalClosure(
      `return (async () => {
        const b = (() => {
          const opts = [], pos = [], exs = [], cmds = []
          const createBuilder = (subName, subDesc) => {
            const sOpts = [], sPos = [], sExs = [], sCmds = []
            const subBuilder = {
              option(flags, description, def) { sOpts.push({ flags, description, def }); return subBuilder },
              positional(spec, description)   { sPos.push({ spec, description }); return subBuilder },
              example(usage, description)     { sExs.push({ usage, description }); return subBuilder },
              command(name, description, callback) {
                const nestedBuilder = createBuilder(name, description)
                if (typeof callback === 'function') callback(nestedBuilder)
                sCmds.push(nestedBuilder.build())
                return subBuilder
              },
              build() { return { name: subName, description: subDesc, options: sOpts, positionals: sPos, examples: sExs, commands: sCmds } }
            }
            return subBuilder
          }
          const rootBuilder = {
            option(flags, description, def) { opts.push({ flags, description, def }); return rootBuilder },
            positional(spec, description)   { pos.push({ spec, description }); return rootBuilder },
            example(usage, description)     { exs.push({ usage, description }); return rootBuilder },
            command(name, description, callback) {
              const subBuilder = createBuilder(name, description)
              if (typeof callback === 'function') callback(subBuilder)
              cmds.push(subBuilder.build())
              return rootBuilder
            },
            build() { return { options: opts, positionals: pos, examples: exs, commands: cmds } }
          }
          return rootBuilder
        })()
        const res = await __crunes_argsRepl(b)
        return (res && typeof res.build === 'function') ? res.build() : res
      })()`,
      [],
      { timeout: 30_000, result: { promise: true, copy: true } }
    )
  }
  const parsedArgs = parseArgs(args, argsSchema)
  if (cachedArgs === undefined) await learnSchema('argsRepl', 'args', argsSchema)

  // Call repl(args) once as session initializer — captures initial prompt
  let initialPrompt = null
  if (hasRunRepl) {
    const initResult = await context.evalClosure(
      `return (async () => { return await __crunes_repl($0) })()`,
      [parsedArgs],
      { arguments: { copy: true }, result: { promise: true, copy: true } }
    )
    if (typeof initResult === 'string') initialPrompt = initResult
  }

  // Extract commandsRepl schema (same inline builder pattern as argsRepl)
  let commandsSchema = null
  if (await context.eval('typeof __crunes_commandsRepl !== "undefined"')) {
    commandsSchema = await context.evalClosure(
      `return (async () => {
        const b = (() => {
          const cmds = []
          const createBuilder = (subName, subDesc) => {
            const sOpts = [], sPos = [], sExs = [], sCmds = []
            const subBuilder = {
              option(flags, description, def) { sOpts.push({ flags, description, def }); return subBuilder },
              positional(spec, description)   { sPos.push({ spec, description }); return subBuilder },
              example(usage, description)     { sExs.push({ usage, description }); return subBuilder },
              command(name, description, callback) {
                const nestedBuilder = createBuilder(name, description)
                if (typeof callback === 'function') callback(nestedBuilder)
                sCmds.push(nestedBuilder.build())
                return subBuilder
              },
              build() { return { name: subName, description: subDesc, options: sOpts, positionals: sPos, examples: sExs, commands: sCmds } }
            }
            return subBuilder
          }
          const rootBuilder = {
            option() { return rootBuilder },
            positional() { return rootBuilder },
            example() { return rootBuilder },
            command(name, description, callback) {
              const subBuilder = createBuilder(name, description)
              if (typeof callback === 'function') callback(subBuilder)
              cmds.push(subBuilder.build())
              return rootBuilder
            },
            build() { return { commands: cmds } }
          }
          return rootBuilder
        })()
        const res = await __crunes_commandsRepl(b)
        return (res && typeof res.build === 'function') ? res.build() : res
      })()`,
      [],
      { timeout: 30_000, result: { promise: true, copy: true } }
    )
  }
  if (cachedCommands === undefined) await learnSchema('commandsRepl', 'commands', commandsSchema)

  // Call bannerRepl(args) once after repl — captures banner text
  let banner = null
  if (await context.eval('typeof __crunes_bannerRepl !== "undefined"')) {
    const bannerResult = await context.evalClosure(
      `return (async () => { return await __crunes_bannerRepl($0) })()`,
      [parsedArgs],
      { arguments: { copy: true }, result: { promise: true, copy: true } }
    )
    if (typeof bannerResult === 'string') banner = bannerResult
  }

  const hasComplete = await context.eval('typeof __crunes_completeInputRepl !== "undefined"')

  /** Inputs that were cancelled or timed out while the rune was still working on them. */
  const unfinished = new Set()

  async function step(input, { signal } = {}) {
    // Ending the session tells the rune, but does not wait long for one that is stuck.
    if (!signal && unfinished.size > 0) signal = AbortSignal.timeout(CLEANUP_GRACE_MS)
    const onAbort = () => {
      context.eval('globalThis.__crunes_abortStep?.()').catch(() => {})
    }
    if (signal?.aborted) onAbort()
    signal?.addEventListener('abort', onAbort, { once: true })
    try {
      // One call: a rune stuck in a loop would hold back a separate one, with nothing to cut it short.
      const evalPromise = context.evalClosure(
        `globalThis.__crunes_createStepSignal()
        return (async () => { return await __crunes_inputRepl($0, globalThis.__crunes_stepSignal) })()`,
        [input],
        { arguments: { copy: true }, result: { promise: true, copy: true } }
      )
      if (!signal) return await evalPromise
      unfinished.add(evalPromise)
      const settled = () => unfinished.delete(evalPromise)
      evalPromise.then(settled, settled)
      const abortPromise = new Promise((_, reject) => {
        const giveUp = () => {
          if (signal.reason?.name === 'TimeoutError') { reject(signal.reason); return }
          const err = new Error('Cancelled')
          err.name = 'AbortError'
          reject(err)
        }
        if (signal.aborted) { giveUp(); return }
        signal.addEventListener('abort', giveUp, { once: true })
      })
      return await Promise.race([evalPromise, abortPromise])
    } finally {
      signal?.removeEventListener('abort', onAbort)
    }
  }

  async function complete(tokens) {
    return context.evalClosure(
      `return (async () => { return await __crunes_completeInputRepl($0) })()`,
      [tokens],
      { arguments: { copy: true }, result: { promise: true, copy: true } }
    )
  }

  const hasDisposeRepl = await context.eval('typeof __crunes_disposeRepl !== "undefined"')

  async function dispose() {
    // A rune still busy with an input that was given up on would hold its own cleanup back.
    const abandoned = unfinished.size > 0
    if (hasDisposeRepl) {
      await settledWithin(context.evalClosure(
        `return (async () => { await __crunes_disposeRepl() })()`,
        [],
        { result: { promise: true, copy: true } }
      ), abandoned ? CLEANUP_GRACE_MS : null)
    }
    const disposed = disposeUtils({ killChildren: abandoned })
    if (abandoned) await settledWithin(disposed, STOP_GRACE_MS)
    else await disposed
    isolate.dispose()
  }

  return { initialPrompt, banner, commandsSchema, step, hasUnfinishedInput: () => unfinished.size > 0, complete: hasComplete ? complete : null, dispose }
}

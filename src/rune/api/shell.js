import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { spawnDetachedJob } from '../../job/spawn-detached.js'
import { resolveShell } from './shell-resolve.js'
import { jobEnv } from '../call-chain.js'
import { checkShellCommand } from '../permissions/shell-check.js'
import { recordCall } from '../../history/index.js'

const ANSI_RE = /\x1b\[[0-9;]*m/g

/**
 * Let a child stop reading its input whenever it likes, as `head` does. Without a listener, the
 * next write ends crunes with EPIPE. The child's exit status says what came of it.
 */
export function allowUnreadInput(child) {
  child.stdin?.on('error', () => {})
}

/**
 * Kill a child and its descendants. On Windows a shell sits between us and the
 * real program, so proc.kill() would terminate only the shell and orphan the
 * grandchild.
 *
 * Returns a promise for when that is done. Await it before exiting: on Windows the kill is a
 * process of its own, which ends unfinished when this one does.
 */
export async function killProcessTree(proc, signal) {
  if (!proc || proc.pid === undefined) return
  if (process.platform === 'win32') {
    try {
      const kill = spawn('taskkill', ['/pid', String(proc.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true })
      await new Promise(resolve => { kill.on('error', resolve); kill.on('close', resolve) })
      return
    } catch {
      proc.kill()
      return
    }
  }
  try {
    process.kill(-proc.pid, signal ?? 'SIGTERM')
  } catch {
    try { proc.kill(signal ?? 'SIGTERM') } catch {}
  }
}

export class ShellError extends Error {
  constructor({ message, stdout, stderr, exitCode }) {
    super(message)
    this.name = 'ShellError'
    this.stdout = stdout
    this.stderr = stderr
    this.exitCode = exitCode
  }
}

export class ShellSession {
  constructor(cmd, { dir, env, binary = false, activeSessions, shell: shellMode }) {
    this.handlers = new Map()
    this.binary = binary
    this.activeSessions = activeSessions
    this._spawnArgs = { cmd, dir, env, shellMode }
    this.proc = null
  }

  open() {
    const { cmd, dir, env, shellMode } = this._spawnArgs
    const resolved = resolveShell(shellMode)
    this._pending = []
    this.proc = spawn(cmd, [], {
      shell:       resolved.path,
      detached:    process.platform !== 'win32',
      cwd:         dir,
      windowsHide: true,
      env: env ? { ...process.env, ...env } : process.env,
    })
    allowUnreadInput(this.proc)

    if (this.activeSessions) {
      this.activeSessions.add(this)
    }

    this.proc.stdout.on('data', chunk => this.emit('stdout', 'data', chunk))
    this.proc.stderr.on('data', chunk => this.emit('stderr', 'data', chunk))
    this.proc.stdout.on('end', () => this.emit('stdout', 'end'))
    this.proc.stderr.on('end', () => this.emit('stderr', 'end'))

    this.proc.on('exit', async code => {
      if (this._pending.length > 0) await Promise.allSettled(this._pending)
      if (this.activeSessions) this.activeSessions.delete(this)
      this.emit('session', 'exit', code ?? 0)
    })
    this.proc.on('error', err => this.emit('session', 'error', err))
  }

  setHandler(type, event, callbackRef) {
    const key = `${type}:${event}`
    this.handlers.set(key, callbackRef)
  }

  emit(type, event, arg) {
    const key = `${type}:${event}`
    const h = this.handlers.get(key)
    if (!h) return

    if (typeof h === 'object' && h.apply) {
      const handleCatch = err => {
        if (err && err.message !== 'Isolate is disposed') {
          console.error('[crunes:debug] shell callback error:', err)
        }
      }

      if (event === 'data') {
        const arrayBuffer = arg.buffer.slice(arg.byteOffset, arg.byteOffset + arg.byteLength)
        const p = h.apply(undefined, [arrayBuffer], { arguments: { copy: true } })
        if (this._pending) {
          this._pending.push(p)
          p.then(() => { const i = this._pending.indexOf(p); if (i !== -1) this._pending.splice(i, 1) }, () => {})
        }
        p.catch(handleCatch)
      } else if (event === 'error') {
        const errStr = arg instanceof Error ? arg.message : String(arg)
        h.apply(undefined, [errStr], { arguments: { copy: true } }).catch(handleCatch)
      } else if (event === 'exit') {
        h.apply(undefined, [arg], { arguments: { copy: true } }).catch(handleCatch)
      } else {
        h.apply(undefined, [], { arguments: { copy: true } }).catch(handleCatch)
      }
    } else {
      h(arg)
    }
  }

  write(chunk) {
    if (!this.proc) return
    if (chunk && typeof chunk === 'object' && chunk.type === 'Buffer') {
      this.proc.stdin.write(Buffer.from(chunk.data))
    } else if (Buffer.isBuffer(chunk) || chunk instanceof Uint8Array) {
      this.proc.stdin.write(chunk)
    } else {
      this.proc.stdin.write(String(chunk))
    }
  }

  terminate() {
    this.handlers.clear()
    this.kill('SIGKILL')
  }

  kill(signal) {
    if (!this.proc) return
    if (this.activeSessions) {
      this.activeSessions.delete(this)
    }
    if (process.platform === 'win32') {
      try {
        spawn('taskkill', ['/pid', String(this.proc.pid), '/t', '/f'], { windowsHide: true })
      } catch {
        this.proc.kill()
      }
    } else {
      try { process.kill(-this.proc.pid, signal ?? 'SIGTERM') } catch {}
    }
  }
}

export function createShellUtils(dir, checkPermission, { trackChild = () => {}, baseEnv = () => process.env, call = null } = {}) {
  const activeSessions = new Set()

  async function exec(cmd, { throw: shouldThrow = true, trim = true, timeout = 30000, env, stdin, binary = false, shell: shellMode } = {}) {
    // Resolve first: the scanner's grammar depends on which shell will run it.
    const resolved = resolveShell(shellMode)
    const programs = checkShellCommand(cmd, resolved.kind, checkPermission)
    const ended = recordCall({ run: programs.join(' + ') || 'shell' }, call)

    const result = await new Promise((resolve, reject) => {
      const proc = spawn(cmd, [], {
        shell:       resolved.path,
        cwd:         dir,
        windowsHide: true,
        env: env ? { ...baseEnv(), ...env } : baseEnv(),
      })

      trackChild(proc)
      allowUnreadInput(proc)

      let stdoutParts = []
      let stdout = ''
      let stderr = ''
      let timedOut = false

      const timer = setTimeout(() => {
        timedOut = true
        killProcessTree(proc, 'SIGKILL')
        reject(new ShellError({
          message: `Command timed out after ${timeout}ms: ${cmd}`,
          stdout: binary ? Buffer.concat(stdoutParts) : stdout,
          stderr,
          exitCode: null,
        }))
      }, timeout)

      // Handle stdin writing/piping. stdin must always end: a child reading to
      // EOF hangs for the full timeout otherwise, including when no stdin was
      // supplied at all.
      if (stdin !== undefined && stdin !== null) {
        if (typeof stdin.pipe === 'function') {
          stdin.pipe(proc.stdin)
        } else if (typeof stdin === 'object' && stdin.type === 'Buffer' && Array.isArray(stdin.data)) {
          proc.stdin.end(Buffer.from(stdin.data))
        } else if (Buffer.isBuffer(stdin) || stdin instanceof Uint8Array) {
          proc.stdin.end(stdin)
        } else {
          proc.stdin.end(String(stdin))
        }
      } else {
        proc.stdin.end()
      }

      if (!binary) proc.stdout.setEncoding('utf8')
      proc.stderr.setEncoding('utf8')
      proc.stdout.on('data', chunk => {
        if (binary) {
          stdoutParts.push(chunk)
        } else {
          stdout += chunk
        }
      })
      proc.stderr.on('data', chunk => { stderr += chunk })

      proc.on('close', exitCode => {
        clearTimeout(timer)
        if (timedOut) return
        
        let finalStdout
        if (binary) {
          finalStdout = new Uint8Array(Buffer.concat(stdoutParts))
        } else {
          finalStdout = stdout.replace(/\r\n/g, '\n').replace(ANSI_RE, '')
        }
        stderr = stderr.replace(/\r\n/g, '\n').replace(ANSI_RE, '')
        resolve({ stdout: finalStdout, stderr, exitCode })
      })

      proc.on('error', err => {
        clearTimeout(timer)
        reject(err)
      })
    }).catch(err => {
      ended({ code: err instanceof ShellError ? 'TIMEOUT' : 'FAILED' })
      throw err
    })
    ended(result.exitCode === null ? { code: 'KILLED' } : { exit: result.exitCode })

    if (result.exitCode !== 0 && shouldThrow) {
      const finalStdout = trim && typeof result.stdout === 'string' ? result.stdout.trim() : result.stdout
      const finalStderr = trim && typeof result.stderr === 'string' ? result.stderr.trim() : result.stderr
      throw new ShellError({
        message: `Command failed (exit ${result.exitCode}): ${cmd}`,
        stdout: finalStdout,
        stderr: finalStderr,
        exitCode: result.exitCode,
      })
    }

    let finalStdout = result.stdout
    let finalStderr = result.stderr
    if (trim) {
      if (typeof finalStdout === 'string') finalStdout = finalStdout.trim()
      if (typeof finalStderr === 'string') finalStderr = finalStderr.trim()
    }

    return {
      stdout: finalStdout,
      stderr: finalStderr,
      exitCode: result.exitCode,
      ok: result.exitCode === 0,
    }
  }

  function execInSession(cmd, opts = {}) {
    checkShellCommand(cmd, resolveShell(opts.shell).kind, checkPermission)
    return new ShellSession(cmd, { dir, ...opts, env: { ...baseEnv(), ...opts.env }, activeSessions })
  }

  async function createShellJob(cmd, opts, { createJob, updateJobPid, jobStdoutPath, jobStderrPath, jobStdinPath, jobPgidPath, spawnedBy, projectDir: jobProjectDir }) {
    const repl = opts?.repl ?? false
    checkShellCommand(cmd, resolveShell(opts?.shell).kind, checkPermission)
    const { id } = await createJob(null, {
      type: 'shell', spawnedBy, runeKey: null, projectDir: jobProjectDir, args: [cmd],
    })
    const outPath = jobStdoutPath(jobProjectDir, id)
    const errPath = jobStderrPath(jobProjectDir, id)
    const childEnv = { ...jobEnv(), ...opts?.env }
    if (repl) {
      const stdinLog = jobStdinPath(jobProjectDir, id)
      fs.writeFileSync(stdinLog, '')
      const jobShell = resolveShell(opts?.shell)
      // Only the process group lets the kill find what a Git Bash exec detaches (see job/kill-tree.js).
      const recordGroup = process.platform === 'win32' && jobShell.kind !== 'cmd'
      // Wrapper process: tails stdinLog and feeds lines into the real child's stdin.
      // Runs detached so it outlives the parent; kill(wrapperPid) kills the full tree.
      const wrapperEnv = {
        ...childEnv,
        CRUNES_SHELL_CMD:  recordGroup ? `cat /proc/$$/pgid > "$CRUNES_JOB_PGID"; ${cmd}` : cmd,
        CRUNES_SHELL_CWD:  jobProjectDir,
        CRUNES_STDIN_LOG:  stdinLog,
        CRUNES_SHELL_PATH: jobShell.path,
        ...(recordGroup ? { CRUNES_JOB_PGID: jobPgidPath(jobProjectDir, id) } : {}),
      }
      const wrapper = `
const {spawn}=require('child_process'),{openSync,closeSync,statSync,readSync}=require('fs')
const child=spawn(process.env.CRUNES_SHELL_CMD,[],{shell:process.env.CRUNES_SHELL_PATH,cwd:process.env.CRUNES_SHELL_CWD,stdio:['pipe','inherit','inherit'],env:process.env,windowsHide:true})
child.stdin.on('error',()=>{});
child.on('exit',code=>process.exit(code??0))
const log=process.env.CRUNES_STDIN_LOG
let offset=0,rem='',done=false
function read(){
  if(done)return
  let fd
  try{fd=openSync(log,'r');const sz=statSync(log).size;if(sz<=offset){sched();return}
  const buf=Buffer.allocUnsafe(sz-offset);const n=readSync(fd,buf,0,buf.length,offset);offset+=n;rem+=buf.slice(0,n).toString()}
  catch{sched();return}finally{try{if(fd!==undefined)closeSync(fd)}catch{}}
  const lines=rem.split('\\n');rem=lines.pop()
  for(const l of lines){if(l==='__CRUNES_STDIN_EOF__'){done=true;child.stdin.end();return}if(l.length>0)child.stdin.write(l+'\\n')}
  sched()
}
function sched(){setTimeout(read,50)}
sched()
`
      // The wrapper is the job: its pid is registered, and killing it takes the tree.
      const { pid } = spawnDetachedJob(process.execPath, ['-e', wrapper], {
        outPath, errPath, cwd: jobProjectDir, env: wrapperEnv,
      })
      await updateJobPid(jobProjectDir, id, pid)
      return { id }
    }
    const resolvedJobShell = resolveShell(opts?.shell)
    const { pid } = spawnDetachedJob(cmd, [], {
      outPath, errPath, cwd: jobProjectDir, env: childEnv, shell: resolvedJobShell.path,
    })
    await updateJobPid(jobProjectDir, id, pid)
    return { id }
  }

  return {
    exec,
    execBinary: (cmd, opts = {}) => exec(cmd, { ...opts, binary: true }),
    spawn: execInSession,
    spawnBinary: (cmd, opts = {}) => execInSession(cmd, { ...opts, binary: true }),
    resolvedShellKind: () => resolveShell(undefined).kind,
    createShellJob,
    dispose() {
      for (const session of activeSessions) {
        try {
          session.terminate()
        } catch {}
      }
      activeSessions.clear()
    }
  }
}

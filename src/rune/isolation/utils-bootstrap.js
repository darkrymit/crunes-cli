// Assembled inside the V8 isolate. Imports from pre-compiled isolate modules for
// md and tree; wires host-side Reference callbacks for fs, shell, and section.
// $__utils_* globals are injected by the host before this module is evaluated.

import * as md from 'crunes:md'
import * as tree from 'crunes:tree'
import { selectNode, toSegments, formatRuneIndex, formatCommandPage } from '../../docs/help-render.js'

// The other half of error-code.js: a host error's code arrives as a line of its stack.
function __restoreCode(err) {
  const code = typeof err?.stack === 'string' && /\n {4}code: (\w+)(?=\n|$)/.exec(err.stack)
  if (code) {
    err.stack = err.stack.replace(code[0], '')
    err.code = code[1]
  }
  return err
}

function __failure(message, code) {
  return Object.assign(new Error(message), code && { code })
}

function __withErrorCodes(ref) {
  const call = method => (...args) => {
    let result
    try {
      result = ref[method](...args)
    } catch (err) {
      throw __restoreCode(err)
    }
    return typeof result?.then === 'function' ? result.then(value => value, err => { throw __restoreCode(err) }) : result
  }
  return { apply: call('apply'), applySync: call('applySync'), applySyncPromise: call('applySyncPromise'), applyIgnored: call('applyIgnored') }
}

for (const name of Object.getOwnPropertyNames(globalThis)) {
  if (name.startsWith('$__') && globalThis[name]?.typeof === 'function') globalThis[name] = __withErrorCodes(globalThis[name])
}

const __vars = JSON.parse($__vars)
const __os = Object.freeze(JSON.parse($__os))
const __stdinIsTTY = Boolean($__stdin_is_tty)

import { TextEncoder, TextDecoder, URL, URLSearchParams, atob, btoa, structuredClone, exactBuffer } from './web-globals.js'
import { AbortController, AbortSignal, CustomEvent, DOMException, Event, EventTarget } from './web-events.js'
import { Blob, File, FormData, Headers, Request, Response, requestDetails, responseFrom, takeSource } from './web-fetch.js'
import {
  CompressionStream, Crypto, CryptoKey, DecompressionStream, MessageChannel, MessageEvent, MessagePort, Performance, SubtleCrypto,
  TextDecoderStream, TextEncoderStream, URLPattern, asKey, compile, compileStreaming, instantiate, instantiateStreaming, navigator, performance,
} from './web-streams.js'
import * as streamClasses from 'web-streams-polyfill'

const { ReadableStream, WritableStream } = streamClasses

for (const [name, streamClass] of Object.entries(streamClasses)) globalThis[name] = streamClass

globalThis.EventTarget = EventTarget
globalThis.Event = Event
globalThis.CustomEvent = CustomEvent
globalThis.DOMException = DOMException

globalThis.TextEncoder = TextEncoder
globalThis.TextDecoder = TextDecoder
globalThis.AbortController = AbortController
globalThis.AbortSignal = AbortSignal

globalThis.Blob = Blob
globalThis.File = File

globalThis.Headers = Headers

globalThis.FormData = FormData

globalThis.URLSearchParams = URLSearchParams

globalThis.URL = URL

globalThis.TextEncoderStream = TextEncoderStream
globalThis.TextDecoderStream = TextDecoderStream
globalThis.CompressionStream = CompressionStream
globalThis.DecompressionStream = DecompressionStream

globalThis.MessageChannel = MessageChannel
globalThis.MessageEvent = MessageEvent
globalThis.MessagePort = MessagePort
globalThis.URLPattern = URLPattern
globalThis.navigator = navigator
WebAssembly.compile = compile
WebAssembly.instantiate = instantiate
WebAssembly.compileStreaming = compileStreaming
WebAssembly.instantiateStreaming = instantiateStreaming

globalThis.structuredClone = structuredClone
globalThis.queueMicrotask = (fn) => Promise.resolve().then(fn)
globalThis.btoa = btoa
globalThis.atob = atob
globalThis.performance = performance
globalThis.Performance = Performance

globalThis.Request = Request

globalThis.Response = Response

function _makeShellSession(cmd, o, binaryMode) {
  const id = $__utils_shell_spawn_open.applySync(undefined, [cmd, o], { arguments: { copy: true } })

  const createHybridReadable = (streamType, binary) => {
    let controller
    const listeners = []
    const decoder = binary ? null : new TextDecoder()

    const stream = new ReadableStream({
      start(c) { controller = c }
    })

    stream.on = (event, callback) => {
      listeners.push({ event, callback })
    }

    const handleChunk = (chunk) => {
      if (!chunk.length) return
      if (controller) { try { controller.enqueue(chunk) } catch (e) {} }
      for (const l of listeners) { if (l.event === 'data') l.callback(chunk) }
    }

    // A character may be cut between two pieces; the decoder keeps its first part.
    const handleData = (ab) => handleChunk(binary ? new Uint8Array(ab) : decoder.decode(ab, { stream: true }))

    const handleEnd = () => {
      if (decoder) handleChunk(decoder.decode())
      if (controller) { try { controller.close() } catch (e) {} }
      for (const l of listeners) { if (l.event === 'end') l.callback() }
    }

    $__utils_shell_spawn_on.applySync(undefined, [id, streamType, 'data', handleData], { arguments: { reference: true } })
    $__utils_shell_spawn_on.applySync(undefined, [id, streamType, 'end', handleEnd], { arguments: { reference: true } })

    return stream
  }

  const stdoutStream = createHybridReadable('stdout', binaryMode)
  const stderrStream = createHybridReadable('stderr', false)

  const stdinStream = new WritableStream({
    async write(chunk) {
      let rawChunk = chunk
      if (ArrayBuffer.isView(rawChunk)) rawChunk = exactBuffer(rawChunk)
      await $__utils_shell_spawn_write.apply(undefined, [id, rawChunk], { arguments: { copy: true }, result: { promise: true } })
    },
    async close() {
      await $__utils_shell_spawn_end.apply(undefined, [id], { result: { promise: true } })
    }
  })

  stdinStream.write = (text) => {
    let rawChunk = text
    if (ArrayBuffer.isView(rawChunk)) rawChunk = exactBuffer(rawChunk)
    $__utils_shell_spawn_write.applySync(undefined, [id, rawChunk], { arguments: { copy: true } })
  }
  stdinStream.end = () => {
    $__utils_shell_spawn_end.applySync(undefined, [id])
  }

  const session = {
    stdin: stdinStream,
    stdout: stdoutStream,
    stderr: stderrStream,
    on(event, callback) {
      $__utils_shell_spawn_on.applySync(undefined, [id, 'session', event, callback], { arguments: { reference: true } })
    },
    open: () => $__utils_shell_spawn_start.applySync(undefined, [id]),
    kill: (signal) => $__utils_shell_spawn_kill.applySync(undefined, [id, signal ?? null])
  }

  if (o && o.signal) {
    o.signal.addEventListener('abort', () => session.kill('SIGTERM'))
  }
  return session
}

/** The parts of a form as a list: { name, value, filename, contentType }. */
function formOf(parts) {
  const form = new FormData()
  for (const { name, value, filename, contentType } of parts) {
    const file = value instanceof Blob || value instanceof Uint8Array
    form.append(name, file && contentType ? new Blob([value], { type: contentType }) : value, file ? filename : undefined)
  }
  return form
}

/** What a handler of http.server gets: a Request, and what only a server knows. */
class IncomingRequest extends Request {
  #closed

  constructor(meta, signal, closed) {
    super(meta.url, { method: meta.body ? 'POST' : 'GET', headers: meta.headers, body: meta.body, signal })
    this.#closed = closed
    Object.defineProperties(this, {
      method: { value: meta.method, enumerable: true },
      pathname: { value: meta.pathname, enumerable: true },
      searchParams: { value: new URLSearchParams(meta.searchParams), enumerable: true },
    })
  }

  closed() { return this.#closed }
  on(event, fn) {
    if (event !== 'close') throw new Error(`Unknown IncomingRequest event: ${event}`)
    this.#closed.then(fn)
  }
}

globalThis.crypto = Object.setPrototypeOf({
  randomUUID: () => $__webcrypto_random_uuid.applySync(undefined, []),
  getRandomValues(array) {
    const buf = $__webcrypto_get_random_values.applySync(undefined, [exactBuffer(array, 'crypto.getRandomValues')], { arguments: { copy: true }, result: { copy: true } })
    new Uint8Array(array.buffer, array.byteOffset, array.byteLength).set(new Uint8Array(buf))
    return array
  },
  subtle: Object.setPrototypeOf({
    digest: (alg, data) => {
      const buf = exactBuffer(data)
      return $__webcrypto_subtle_digest.apply(undefined, [alg, buf], { arguments: { copy: true }, result: { promise: true, copy: true } })
    },
    sign: (alg, key, data) => {
      const buf = exactBuffer(data)
      return $__webcrypto_subtle_sign.apply(undefined, [alg, key, buf], { arguments: { copy: true }, result: { promise: true, copy: true } })
    },
    verify: (alg, key, sig, data) => {
      const sigBuf = exactBuffer(sig)
      const dataBuf = exactBuffer(data)
      return $__webcrypto_subtle_verify.apply(undefined, [alg, key, sigBuf, dataBuf], { arguments: { copy: true }, result: { promise: true, copy: true } })
    },
    encrypt: (alg, key, data) => {
      const buf = exactBuffer(data)
      return $__webcrypto_subtle_encrypt.apply(undefined, [alg, key, buf], { arguments: { copy: true }, result: { promise: true, copy: true } })
    },
    decrypt: (alg, key, data) => {
      const buf = exactBuffer(data)
      return $__webcrypto_subtle_decrypt.apply(undefined, [alg, key, buf], { arguments: { copy: true }, result: { promise: true, copy: true } })
    },
    generateKey: (alg, extractable, usages) =>
      $__webcrypto_subtle_generate_key.apply(undefined, [alg, extractable, usages], { arguments: { copy: true }, result: { promise: true, copy: true } }).then(asKey),
    importKey: (format, keyData, alg, extractable, usages) => {
      const data = ArrayBuffer.isView(keyData) ? exactBuffer(keyData) : keyData
      return $__webcrypto_subtle_import_key.apply(undefined, [format, data, alg, extractable, usages], { arguments: { copy: true }, result: { promise: true, copy: true } }).then(asKey)
    },
    exportKey: (format, key) =>
      $__webcrypto_subtle_export_key.apply(undefined, [format, key], { arguments: { copy: true }, result: { promise: true, copy: true } }),
    deriveKey: (alg, baseKey, derivedAlg, extractable, usages) =>
      $__webcrypto_subtle_derive_key.apply(undefined, [alg, baseKey, derivedAlg, extractable, usages], { arguments: { copy: true }, result: { promise: true, copy: true } }).then(asKey),
    deriveBits: (alg, baseKey, length) =>
      $__webcrypto_subtle_derive_bits.apply(undefined, [alg, baseKey, length], { arguments: { copy: true }, result: { promise: true, copy: true } }),
    wrapKey: (format, key, wrappingKey, wrapAlg) =>
      $__webcrypto_subtle_wrap_key.apply(undefined, [format, key, wrappingKey, wrapAlg], { arguments: { copy: true }, result: { promise: true, copy: true } }),
    unwrapKey: (format, wrappedData, unwrappingKey, unwrapAlg, unwrappedAlg, extractable, usages) => {
      const buf = exactBuffer(wrappedData)
      return $__webcrypto_subtle_unwrap_key.apply(undefined, [format, buf, unwrappingKey, unwrapAlg, unwrappedAlg, extractable, usages], { arguments: { copy: true }, result: { promise: true, copy: true } }).then(asKey)
    },
  }, SubtleCrypto.prototype),
}, Crypto.prototype)
globalThis.Crypto = Crypto
globalThis.SubtleCrypto = SubtleCrypto
globalThis.CryptoKey = CryptoKey

globalThis.utils = {
  fs: {
    cwd:    ()           => $__projectDir,
    resolve:(p)          => $__utils_fs_resolve.apply(undefined, [p], { result: { promise: true, copy: true } }),
    read:   (p, o) => $__utils_fs_read.apply(undefined, [p, o], { arguments: { copy: true }, result: { promise: true, copy: true } }),
    exists: (p)    => $__utils_fs_exists.apply(undefined, [p], { result: { promise: true } }),
    glob:   (p, o) => $__utils_fs_glob.apply(undefined, [p, o], { arguments: { copy: true }, result: { promise: true, copy: true } }),
    write:  (p, c) => $__utils_fs_write.apply(undefined, [p, c], { arguments: { copy: true }, result: { promise: true } }),
    copy:   (src, dest) => $__utils_fs_copy.apply(undefined, [src, dest], { result: { promise: true } }),
    remove: (path, opts) => $__utils_fs_remove.apply(undefined, [path, opts], { arguments: { copy: true }, result: { promise: true } }),
    move:   (src, dest)  => $__utils_fs_move.apply(undefined, [src, dest], { result: { promise: true } }),
    stat:   (path)       => $__utils_fs_stat.apply(undefined, [path], { result: { promise: true, copy: true } }),
    mkdir:  (path)       => $__utils_fs_mkdir.apply(undefined, [path], { result: { promise: true } }),
    readBytes: async (path, opts) => {
      const ab = await $__utils_fs_read_bytes.apply(undefined, [path, opts], { arguments: { copy: true }, result: { promise: true, copy: true } })
      return ab ? new Uint8Array(ab) : null
    },
    readBytesStream: (path) => {
      let streamId = null
      return new ReadableStream({
        async start() {
          streamId = await $__utils_fs_readStream.apply(undefined, [path], { result: { promise: true } })
        },
        async pull(controller) {
          const ab = await $__utils_fs_readStream_next.apply(undefined, [streamId], { result: { promise: true, copy: true } })
          if (ab === null) controller.close()
          else controller.enqueue(new Uint8Array(ab))
        }
      })
    },
    readStream: (path) => {
      return globalThis.utils.fs.readBytesStream(path).pipeThrough(new TextDecoderStream())
    },
    readLinesStream: (path, opts) => {
      let streamId = null
      return new ReadableStream({
        async start() {
          streamId = await $__utils_fs_readLines.apply(undefined, [path, opts], { arguments: { copy: true }, result: { promise: true } })
        },
        async pull(controller) {
          const lines = await $__utils_fs_readLines_next.apply(undefined, [streamId], { result: { promise: true, copy: true } })
          if (lines === null) controller.close()
          else for (const line of lines) controller.enqueue(line)
        },
        async cancel() {
          if (streamId !== null) await $__utils_fs_readLines_cancel.apply(undefined, [streamId], { result: { promise: true } })
        }
      })
    },
    writeBytesStream: (path) => {
      let streamId = null
      return new WritableStream({
        async start() {
          streamId = await $__utils_fs_writeStream.apply(undefined, [path], { result: { promise: true } })
        },
        async write(chunk) {
          if (!(chunk instanceof Uint8Array)) throw new TypeError('writeBytesStream requires Uint8Array chunks')
          await $__utils_fs_writeStream_write.apply(undefined, [streamId, chunk.buffer, chunk.byteOffset, chunk.byteLength], { arguments: { copy: true }, result: { promise: true } })
        },
        async close() {
          if (streamId !== null) {
            await $__utils_fs_writeStream_close.apply(undefined, [streamId], { result: { promise: true } })
          }
        },
        async abort() {
          if (streamId !== null) {
            await $__utils_fs_writeStream_close.apply(undefined, [streamId], { result: { promise: true } })
          }
        }
      })
    },
    writeStream: (path) => {
      const wsBytes = globalThis.utils.fs.writeBytesStream(path)
      const writer = wsBytes.getWriter()
      const encoder = new TextEncoder()
      return new WritableStream({
        async write(chunk) {
          await writer.write(encoder.encode(chunk))
        },
        async close() {
          await writer.close()
        },
        async abort(reason) {
          await writer.abort(reason)
        }
      })
    },
    writeBytes: (path, content) => {
      if (!(content instanceof Uint8Array)) throw new TypeError('writeBytes requires a Uint8Array')
      return $__utils_fs_write_bytes.apply(undefined, [path, content.buffer, content.byteOffset, content.byteLength], { arguments: { copy: true }, result: { promise: true } })
    },
    append: (p, c) => $__utils_fs_append.apply(undefined, [p, c], { arguments: { copy: true }, result: { promise: true } }),
    appendBytes: async (p, content) => {
      if (!(content instanceof Uint8Array)) throw new TypeError('appendBytes requires a Uint8Array')
      return $__utils_fs_append_bytes.apply(undefined, [p, content.buffer, content.byteOffset, content.byteLength], { arguments: { copy: true }, result: { promise: true } })
    },
    appendBytesStream: (path) => {
      let streamId = null
      return new WritableStream({
        async start() {
          streamId = await $__utils_fs_appendStream.apply(undefined, [path], { result: { promise: true } })
        },
        async write(chunk) {
          if (!(chunk instanceof Uint8Array)) throw new TypeError('appendBytesStream requires Uint8Array chunks')
          await $__utils_fs_writeStream_write.apply(undefined, [streamId, chunk.buffer, chunk.byteOffset, chunk.byteLength], { arguments: { copy: true }, result: { promise: true } })
        },
        async close() {
          if (streamId !== null) {
            await $__utils_fs_writeStream_close.apply(undefined, [streamId], { result: { promise: true } })
          }
        },
        async abort() {
          if (streamId !== null) {
            await $__utils_fs_writeStream_close.apply(undefined, [streamId], { result: { promise: true } })
          }
        }
      })
    },
    chmod: (p, mode) => $__utils_fs_chmod.apply(undefined, [p, mode], { arguments: { copy: true }, result: { promise: true } }),
    prepend: (p, c) => $__utils_fs_prepend.apply(undefined, [p, c], { arguments: { copy: true }, result: { promise: true } }),
    watch: (pattern, callback, opts) => {
      const id = $__utils_fs_watch.applySync(undefined, [pattern, callback, opts ?? {}], { arguments: { reference: true } })
      return {
        stop: () => $__utils_fs_watch_stop.applySync(undefined, [id])
      }
    },
    replace: async (p, regex, replacement) => {
      const content = await globalThis.utils.fs.read(p);
      const newContent = content.replace(regex, replacement);
      await globalThis.utils.fs.write(p, newContent);
    },
  },
  shell: {
    exec: async (cmd, o) => {
      let stdinStreamId = null
      let opts = { ...o }
      const hasStdinStream = o && o.stdin && typeof o.stdin.getReader === 'function'
      
      if (hasStdinStream) {
        stdinStreamId = 'shell_stdin_' + Math.random().toString(36).slice(2)
        delete opts.stdin
      } else if (ArrayBuffer.isView(o?.stdin)) {
        opts.stdin = { type: 'Buffer', data: Array.from(new Uint8Array(exactBuffer(o.stdin))) }
      }
      
      const promise = $__utils_shell_exec.apply(
        undefined, 
        [cmd, opts, stdinStreamId], 
        { arguments: { copy: true }, result: { promise: true, copy: true } }
      )
      
      if (hasStdinStream) {
        const reader = o.stdin.getReader()
        const pump = async () => {
          try {
            while (true) {
              const { value, done } = await reader.read()
              if (done) break
              
              let chunk = value
              if (typeof chunk === 'string') {
                chunk = new TextEncoder().encode(chunk)
              }
              if (!(chunk instanceof Uint8Array)) {
                throw new TypeError('stdin stream must yield string or Uint8Array chunks')
              }
              
              await $__utils_fs_writeStream_write.apply(
                undefined,
                [stdinStreamId, chunk.buffer, chunk.byteOffset, chunk.byteLength],
                { arguments: { copy: true }, result: { promise: true } }
              )
            }
          } finally {
            await $__utils_fs_writeStream_close.apply(
              undefined, 
              [stdinStreamId], 
              { result: { promise: true } }
            )
          }
        }
        pump()
      }
      
      return await promise
    },
    execBinary: async (cmd, o) => {
      let stdinStreamId = null
      let opts = { ...o, binary: true }
      const hasStdinStream = o && o.stdin && typeof o.stdin.getReader === 'function'

      if (hasStdinStream) {
        stdinStreamId = 'shell_stdin_' + Math.random().toString(36).slice(2)
        delete opts.stdin
      } else if (ArrayBuffer.isView(o?.stdin)) {
        opts.stdin = { type: 'Buffer', data: Array.from(new Uint8Array(exactBuffer(o.stdin))) }
      }

      const promise = $__utils_shell_exec.apply(
        undefined,
        [cmd, opts, stdinStreamId],
        { arguments: { copy: true }, result: { promise: true, copy: true } }
      )

      if (hasStdinStream) {
        const reader = o.stdin.getReader()
        const pump = async () => {
          try {
            while (true) {
              const { value, done } = await reader.read()
              if (done) break
              let chunk = value
              if (typeof chunk === 'string') chunk = new TextEncoder().encode(chunk)
              if (!(chunk instanceof Uint8Array)) throw new TypeError('stdin stream must yield string or Uint8Array chunks')
              await $__utils_fs_writeStream_write.apply(
                undefined,
                [stdinStreamId, chunk.buffer, chunk.byteOffset, chunk.byteLength],
                { arguments: { copy: true }, result: { promise: true } }
              )
            }
          } finally {
            await $__utils_fs_writeStream_close.apply(undefined, [stdinStreamId], { result: { promise: true } })
          }
        }
        pump()
      }

      const res = await promise
      if (res && res.stdout instanceof ArrayBuffer) {
        return { ...res, stdout: new Uint8Array(res.stdout) }
      }
      return res
    },
    spawn: (cmd, o) => _makeShellSession(cmd, o, false),
    spawnBinary: (cmd, o) => _makeShellSession(cmd, o, true),
    job: {
      start:     (cmd, opts) => $__utils_shell_job_start.apply(undefined, [cmd, opts], { arguments: { copy: true }, result: { promise: true, copy: true } }),
      kill:      (id, signal) => $__utils_shell_job_kill.apply(undefined, [id, signal ?? null], { arguments: { copy: true }, result: { promise: true } }),
      exists:    (id) => $__utils_shell_job_exists.apply(undefined, [id], { result: { promise: true, copy: true } }),
      stdout:    (id) => $__utils_shell_job_stdout.apply(undefined, [id], { result: { promise: true, copy: true } }),
      stderr:    (id) => $__utils_shell_job_stderr.apply(undefined, [id], { result: { promise: true, copy: true } }),
      write:     (id, text) => $__utils_shell_job_write.apply(undefined, [id, text], { arguments: { copy: true }, result: { promise: true } }),
      writeEof:  (id) => $__utils_shell_job_write_eof.apply(undefined, [id], { arguments: { copy: true }, result: { promise: true } }),
    },
  },
  section: {
    create: (name, data, o) => $__utils_section_create.applySync(undefined, [name, data, o], { arguments: { copy: true }, result: { copy: true } }),
    emit: (sectionOrArray) => $__utils_section_emit.applySync(undefined, [sectionOrArray], { arguments: { copy: true } }),
    match: (sectionName, patterns) => $__utils_section_match.applySync(undefined, [sectionName, patterns], { arguments: { copy: true }, result: { copy: true } }),
    selected: () => $__utils_section_selected.applySync(undefined, [], { result: { copy: true } }),
  },
  rune: {
    exec: (key, args, opts) => $__utils_rune_exec
      .apply(undefined, [key, args, opts], { arguments: { copy: true }, result: { promise: true, copy: true } }),
    spawn: (key, args, opts) => {
      const id = $__utils_rune_spawn_open.applySync(undefined, [key, args, opts], { arguments: { copy: true } })

      const createHybridReadable = (streamType) => {
        let controller
        const listeners = []
        const decoder = new TextDecoder()
        const stream = new ReadableStream({ start(c) { controller = c } })
        stream.on = (event, callback) => { listeners.push({ event, callback }) }
        const handleChunk = (chunk) => {
          if (!chunk) return
          try { if (controller) controller.enqueue(chunk) } catch {}
          for (const l of listeners) { if (l.event === 'data') l.callback(chunk) }
        }
        // A character may be cut between two pieces; the decoder keeps its first part.
        const handleData = (ab) => handleChunk(decoder.decode(ab, { stream: true }))
        const handleEnd = () => {
          handleChunk(decoder.decode())
          try { if (controller) controller.close() } catch {}
          for (const l of listeners) { if (l.event === 'end') l.callback() }
        }
        $__utils_rune_spawn_on.applySync(undefined, [id, streamType, 'data', handleData], { arguments: { reference: true } })
        $__utils_rune_spawn_on.applySync(undefined, [id, streamType, 'end', handleEnd], { arguments: { reference: true } })
        return stream
      }

      const stdoutStream = createHybridReadable('stdout')
      const stderrStream = createHybridReadable('stderr')

      return {
        stdout: stdoutStream,
        stderr: stderrStream,
        on(event, callback) {
          $__utils_rune_spawn_on.applySync(undefined, [id, 'session', event, callback], { arguments: { reference: true } })
        },
        open: () => $__utils_rune_spawn_start.applySync(undefined, [id]),
        kill: (signal) => $__utils_rune_spawn_kill.applySync(undefined, [id, signal ?? null]),
        write: (text) => $__utils_rune_spawn_write.applySync(undefined, [id, text], { arguments: { copy: true } }),
        writeCommand: (nameOrText, args) => $__utils_rune_spawn_write_command.applySync(undefined, [id, nameOrText, args ?? null], { arguments: { copy: true } }),
        writeEof: () => $__utils_rune_spawn_write_eof.applySync(undefined, [id]),
        writeInterrupt: () => $__utils_rune_spawn_write_interrupt.applySync(undefined, [id]),
        stdin: {
          write: (chunk) => $__utils_rune_spawn_stdin_write.applySync(undefined, [id, chunk], { arguments: { copy: true } }),
        },
      }
    },
    job: {
      start:    (key, args, opts)  => $__utils_rune_job_start.apply(undefined, [key, args, opts], { arguments: { copy: true }, result: { promise: true, copy: true } }),
      kill:     (id, signal) => $__utils_rune_job_kill.apply(undefined, [id, signal ?? null], { arguments: { copy: true }, result: { promise: true } }),
      exists:   (id)         => $__utils_rune_job_exists.apply(undefined, [id], { result: { promise: true, copy: true } }),
      stdout:   (id)         => $__utils_rune_job_stdout.apply(undefined, [id], { result: { promise: true, copy: true } }),
      stderr:   (id)         => $__utils_rune_job_stderr.apply(undefined, [id], { result: { promise: true, copy: true } }),
      sections: (id)         => $__utils_rune_job_sections.apply(undefined, [id], { result: { promise: true, copy: true } }),
      write:    (id, text)   => $__utils_rune_job_write.apply(undefined, [id, text], { arguments: { copy: true }, result: { promise: true } }),
      writeCommand: (id, nameOrText, args) => $__utils_rune_job_write_command.apply(undefined, [id, nameOrText, args ?? null], { arguments: { copy: true }, result: { promise: true } }),
      writeEof: (id)         => $__utils_rune_job_write_eof.apply(undefined, [id], { arguments: { copy: true }, result: { promise: true } }),
    },
  },
  json: {
    read:        (p, o) => $__utils_json_read.apply(undefined, [p, o], { arguments: { copy: true }, result: { promise: true, copy: true } }),
    readPath:    (p, q, f, o) => $__utils_json_readPath.apply(undefined, [p, q, f, o], { arguments: { copy: true }, result: { promise: true, copy: true } }),
    readPathAll: (p, q, f, o) => $__utils_json_readPathAll.apply(undefined, [p, q, f, o], { arguments: { copy: true }, result: { promise: true, copy: true } }),
    write:       (p, d, o) => $__utils_json_write.apply(undefined, [p, d, o], { arguments: { copy: true }, result: { promise: true } }),
    writePath:   (p, q, v, o) => $__utils_json_writePath.apply(undefined, [p, q, v, o], { arguments: { copy: true }, result: { promise: true } }),
    parse:       (t, o) => $__utils_json_parse.applySync(undefined, [t, o], { arguments: { copy: true }, result: { copy: true } }),
    stringify:   (d, o) => $__utils_json_stringify.applySync(undefined, [d, o], { arguments: { copy: true }, result: { copy: true } }),
    modify: async (filepath, callback, opts = {}) => {
      const { initial, spaces = 2, format } = opts
      const missing = !(await globalThis.utils.fs.exists(filepath))
      if (missing && initial === undefined) {
        await globalThis.utils.json.read(filepath, { format })
      }
      const data = missing ? JSON.parse(JSON.stringify(initial)) : await globalThis.utils.json.read(filepath, { format })
      const result = await callback(data, { exists: !missing })
      await globalThis.utils.json.write(filepath, result !== undefined ? result : data, { spaces, format })
    },
  },
  yaml: {
    parse:       (t) => $__utils_yaml_parse.applySync(undefined, [t], { arguments: { copy: true }, result: { copy: true } }),
    stringify:   (d, o) => $__utils_yaml_stringify.applySync(undefined, [d, o], { arguments: { copy: true }, result: { copy: true } }),
    read:        (p, o) => $__utils_yaml_read.apply(undefined, [p, o], { arguments: { copy: true }, result: { promise: true, copy: true } }),
    write:       (p, d, o) => $__utils_yaml_write.apply(undefined, [p, d, o], { arguments: { copy: true }, result: { promise: true } }),
    readPath:    (p, q, f) => $__utils_yaml_readPath.apply(undefined, [p, q, f], { arguments: { copy: true }, result: { promise: true, copy: true } }),
    readPathAll: (p, q, f) => $__utils_yaml_readPathAll.apply(undefined, [p, q, f], { arguments: { copy: true }, result: { promise: true, copy: true } }),
    writePath:   (p, q, v, o) => $__utils_yaml_writePath.apply(undefined, [p, q, v, o], { arguments: { copy: true }, result: { promise: true } }),
    modify: async (filepath, callback, opts = {}) => {
      const { initial, indent = 2 } = opts
      const missing = !(await globalThis.utils.fs.exists(filepath))
      if (missing && initial === undefined) {
        await globalThis.utils.yaml.read(filepath)
      }
      const data = missing
        ? JSON.parse(JSON.stringify(initial))
        : await globalThis.utils.yaml.read(filepath)
      const result = await callback(data, { exists: !missing })
      await globalThis.utils.yaml.write(filepath, result !== undefined ? result : data, { indent })
    },
  },
  xml: {
    parse:       (t) => $__utils_xml_parse.applySync(undefined, [t], { arguments: { copy: true }, result: { copy: true } }),
    stringify:   (d, o) => $__utils_xml_stringify.applySync(undefined, [d, o], { arguments: { copy: true }, result: { copy: true } }),
    read:        (p, o) => $__utils_xml_read.apply(undefined, [p, o], { arguments: { copy: true }, result: { promise: true, copy: true } }),
    write:       (p, d, o) => $__utils_xml_write.apply(undefined, [p, d, o], { arguments: { copy: true }, result: { promise: true } }),
    readPath:    (p, q, f) => $__utils_xml_readPath.apply(undefined, [p, q, f], { arguments: { copy: true }, result: { promise: true, copy: true } }),
    readPathAll: (p, q, f) => $__utils_xml_readPathAll.apply(undefined, [p, q, f], { arguments: { copy: true }, result: { promise: true, copy: true } }),
    writePath:   (p, q, v, o) => $__utils_xml_writePath.apply(undefined, [p, q, v, o], { arguments: { copy: true }, result: { promise: true } }),
    modify: async (filepath, callback, opts = {}) => {
      const { initial, indent = 2 } = opts
      const missing = !(await globalThis.utils.fs.exists(filepath))
      if (missing && initial === undefined) {
        await globalThis.utils.xml.read(filepath)
      }
      const data = missing ? JSON.parse(JSON.stringify(initial)) : await globalThis.utils.xml.read(filepath)
      const result = await callback(data, { exists: !missing })
      await globalThis.utils.xml.write(filepath, result !== undefined ? result : data, { indent })
    },
  },
  csv: {
    read:              (p, o)    => $__utils_csv_read.apply(undefined, [p, o], { arguments: { copy: true }, result: { promise: true, copy: true } }),
    readObjects:       (p, o)    => $__utils_csv_read_objects.apply(undefined, [p, o], { arguments: { copy: true }, result: { promise: true, copy: true } }),
    write:             (p, d, o) => $__utils_csv_write.apply(undefined, [p, d, o], { arguments: { copy: true }, result: { promise: true } }),
    writeObjects:      (p, d, o) => $__utils_csv_write_objects.apply(undefined, [p, d, o], { arguments: { copy: true }, result: { promise: true } }),
    headers:           (p, o)    => $__utils_csv_headers.apply(undefined, [p, o], { arguments: { copy: true }, result: { promise: true, copy: true } }),
    count:             (p, o)    => $__utils_csv_count.apply(undefined, [p, o], { arguments: { copy: true }, result: { promise: true } }),
    append:            (p, r, o) => $__utils_csv_append.apply(undefined, [p, r, o], { arguments: { copy: true }, result: { promise: true } }),
    appendObjects:     (p, d, o) => $__utils_csv_append_objects.apply(undefined, [p, d, o], { arguments: { copy: true }, result: { promise: true } }),
    parse:             (c, o)    => $__utils_csv_parse.applySync(undefined, [c, o], { arguments: { copy: true }, result: { copy: true } }),
    parseObjects:      (c, o)    => $__utils_csv_parse_objects.applySync(undefined, [c, o], { arguments: { copy: true }, result: { copy: true } }),
    stringify:         (r, o)    => $__utils_csv_stringify.applySync(undefined, [r, o], { arguments: { copy: true }, result: { copy: true } }),
    stringifyObjects:  (d, o)    => $__utils_csv_stringify_objects.applySync(undefined, [d, o], { arguments: { copy: true }, result: { copy: true } }),
    readStream: (p, o) => {
      let streamId = null
      return new ReadableStream({
        async start() {
          streamId = await $__utils_csv_readStream.apply(undefined, [p, o], { arguments: { copy: true }, result: { promise: true } })
        },
        async pull(controller) {
          const row = await $__utils_csv_readStream_next.apply(undefined, [streamId], { result: { promise: true, copy: true } })
          if (row === null) controller.close()
          else controller.enqueue(row)
        }
      })
    },
    readObjectsStream: (p, o) => {
      let streamId = null
      let columnsResolve, aliasesResolve
      const columnsPromise = new Promise(res => { columnsResolve = res })
      const aliasesPromise = new Promise(res => { aliasesResolve = res })
      const rows = new ReadableStream({
        async start() {
          streamId = await $__utils_csv_readObjectsStream.apply(undefined, [p, o], { arguments: { copy: true }, result: { promise: true } })
          const meta = await $__utils_csv_readObjectsStream_meta.apply(undefined, [streamId], { result: { promise: true, copy: true } })
          columnsResolve(meta.columns)
          aliasesResolve(meta.aliases)
        },
        async pull(controller) {
          const row = await $__utils_csv_readObjectsStream_next.apply(undefined, [streamId], { result: { promise: true, copy: true } })
          if (row === null) controller.close()
          else controller.enqueue(row)
        }
      })
      return { columns: columnsPromise, aliases: aliasesPromise, rows }
    },
    writeStream: (p, o) => {
      let streamId = null
      return new WritableStream({
        async start() {
          streamId = await $__utils_csv_writeStream.apply(undefined, [p, o], { arguments: { copy: true }, result: { promise: true } })
        },
        async write(row) {
          await $__utils_csv_writeStream_write.apply(undefined, [streamId, row], { arguments: { copy: true }, result: { promise: true } })
        },
        async close() {
          if (streamId !== null) await $__utils_csv_writeStream_close.apply(undefined, [streamId], { result: { promise: true } })
        },
        async abort() {
          if (streamId !== null) await $__utils_csv_writeStream_close.apply(undefined, [streamId], { result: { promise: true } })
        }
      })
    },
    writeObjectsStream: (p, o) => {
      let streamId = null
      return new WritableStream({
        async start() {
          streamId = await $__utils_csv_writeObjectsStream.apply(undefined, [p, o], { arguments: { copy: true }, result: { promise: true } })
        },
        async write(record) {
          await $__utils_csv_writeObjectsStream_write.apply(undefined, [streamId, record], { arguments: { copy: true }, result: { promise: true } })
        },
        async close() {
          if (streamId !== null) await $__utils_csv_writeObjectsStream_close.apply(undefined, [streamId], { result: { promise: true } })
        },
        async abort() {
          if (streamId !== null) await $__utils_csv_writeObjectsStream_close.apply(undefined, [streamId], { result: { promise: true } })
        }
      })
    },
  },
  http: {
    fetch: async (input, init = {}) => {
      if (Array.isArray(init?.body)) init = { ...init, body: formOf(init.body) }
      const request = new Request(input, init)
      const { address, signal } = requestDetails(request)
      signal?.throwIfAborted()
      const body = takeSource(request)
      const opts = { method: request.method, headers: Object.fromEntries(request.headers), redirect: request.redirect }
      const failure = (msg, code) => signal?.aborted ? signal.reason : __failure(msg, code)
      const signalArgs = signal
        ? [(abortCb) => {
            const abort = () => abortCb.applyIgnored(undefined, [])
            if (signal.aborted) abort()
            else signal.addEventListener('abort', abort)
          }]
        : []

      const options = { arguments: { reference: true }, result: { promise: true, copy: true } }
      const send = () => {
        if (!(body instanceof ReadableStream)) return $__utils_http_fetch.apply(undefined, [address, { ...opts, body }, ...signalArgs], options)
        const reader = body.getReader()
        const pullChunk = async () => {
          const { done, value } = await reader.read()
          return done ? null : exactBuffer(value, 'A body stream')
        }
        return $__utils_http_body_reader.apply(undefined, [address, opts, pullChunk, ...signalArgs], options)
      }
      const orFail = promise => promise.catch(err => { throw failure(err.message, err.code) })

      const { bodyId, headers, ...meta } = await orFail(send())
      const stream = bodyId === null ? null : new ReadableStream({
        async pull(controller) {
          const piece = await orFail($__utils_http_body_next.apply(undefined, [bodyId], { result: { promise: true, copy: true } }))
          if (piece === null) controller.close()
          else controller.enqueue(new Uint8Array(piece))
        },
        cancel() { $__utils_http_body_cancel.applySync(undefined, [bodyId]) },
      }, { highWaterMark: 0 })
      return responseFrom({ ...meta, type: 'basic' }, headers, stream)
    },
    server(port, opts = {}) {
      const id = $__utils_http_server_create.applySync(undefined, [port, opts], { arguments: { copy: true } })
      let resolvedPort = port
      return {
        _httpServerId: id,
        get port() { return resolvedPort },
        on(event, handler) {
          if (event !== 'request') throw new Error(`Unknown http.server event: ${event}`)
          $__utils_http_server_set_handler.applySync(undefined, [id, async (meta) => {
            const abortCtrl = new AbortController()
            const closedPromise = $__utils_http_server_request_closed
              .apply(undefined, [id, meta.reqId], { result: { promise: true } })
            closedPromise.then(() => abortCtrl.abort())

            const req = new IncomingRequest(meta, abortCtrl.signal, closedPromise)
            const response = await handler(req)
            const resHeaders = {}
            if (response.headers) response.headers.forEach((v, k) => { if (k !== 'set-cookie') resHeaders[k] = v })
            const cookies = response.headers?.getSetCookie?.() ?? []
            if (cookies.length) resHeaders['set-cookie'] = cookies
            const bodyData = response instanceof Response && response.body ? await response.arrayBuffer() : null
            return {
              status: response.status,
              statusText: response.statusText,
              headers: resHeaders,
              body: bodyData,
            }
          }], { arguments: { reference: true } })
        },
        async open() {
          resolvedPort = await $__utils_http_server_open.apply(undefined, [id], { result: { promise: true, copy: true } })
        },
        async close() {
          await $__utils_http_server_close.apply(undefined, [id], { result: { promise: true } })
        },
        async closed() {
          await $__utils_http_server_closed.apply(undefined, [id], { result: { promise: true } })
        },
      }
    },
  },
  env: {
    read: (key, fallback) => $__utils_env_read
      .apply(undefined, [key, fallback], { arguments: { copy: true }, result: { promise: true, copy: true } })
      .then(r => r !== null ? r : fallback),
    has: (key) => $__utils_env_has
      .apply(undefined, [key], { result: { promise: true } }),
  },
  vars: {
    read: (key, fallback = undefined) => Object.hasOwn(__vars, key) ? __vars[key] : fallback,
    has: (key) => Object.hasOwn(__vars, key),
  },
  os: __os,
  stdin: {
    get isTTY() { return __stdinIsTTY },
    readBytes: async (opts) => {
      const ab = await $__utils_stdin_read_bytes.apply(undefined, [opts], { arguments: { copy: true }, result: { promise: true, copy: true } })
      return ab ? new Uint8Array(ab) : null
    },
    read: async (opts) => {
      const bytes = await globalThis.utils.stdin.readBytes(opts)
      return bytes ? new TextDecoder().decode(bytes) : null
    },
  },
  archive: {
    zip:     (s, d) => $__utils_archive_zip.apply(undefined,     [s, d], { result: { promise: true } }),
    unzip:   (s, d) => $__utils_archive_unzip.apply(undefined,   [s, d], { result: { promise: true } }),
    tar:   (s, d, o) => $__utils_archive_tar.apply(undefined,   [s, d, o], { arguments: { copy: true }, result: { promise: true } }),
    untar: (s, d, o) => $__utils_archive_untar.apply(undefined, [s, d, o], { arguments: { copy: true }, result: { promise: true } }),
    zipStream: (source) => {
      let streamId = null
      return new ReadableStream({
        async start() {
          streamId = await $__utils_archive_zipStream.apply(undefined, [source], { result: { promise: true } })
        },
        async pull(controller) {
          const ab = await $__utils_fs_readStream_next.apply(undefined, [streamId], { result: { promise: true, copy: true } })
          if (ab === null) controller.close()
          else controller.enqueue(new Uint8Array(ab))
        }
      })
    },
    tarStream: (source, opts) => {
      let streamId = null
      return new ReadableStream({
        async start() {
          streamId = await $__utils_archive_tarStream.apply(undefined, [source, opts], { arguments: { copy: true }, result: { promise: true } })
        },
        async pull(controller) {
          const ab = await $__utils_fs_readStream_next.apply(undefined, [streamId], { result: { promise: true, copy: true } })
          if (ab === null) controller.close()
          else controller.enqueue(new Uint8Array(ab))
        }
      })
    },
    unzipStream: (dest) => {
      let streamId = null
      return new WritableStream({
        async start() {
          streamId = await $__utils_archive_unzipStream.apply(undefined, [dest], { result: { promise: true } })
        },
        async write(chunk) {
          if (!(chunk instanceof Uint8Array)) throw new TypeError('unzipStream requires Uint8Array chunks')
          await $__utils_fs_writeStream_write.apply(undefined, [streamId, chunk.buffer, chunk.byteOffset, chunk.byteLength], { arguments: { copy: true }, result: { promise: true } })
        },
        async close() {
          if (streamId !== null) {
            await $__utils_fs_writeStream_close.apply(undefined, [streamId], { result: { promise: true } })
          }
        },
        async abort() {
          if (streamId !== null) {
            await $__utils_fs_writeStream_close.apply(undefined, [streamId], { result: { promise: true } })
          }
        }
      })
    },
    untarStream: (dest, opts) => {
      let streamId = null
      return new WritableStream({
        async start() {
          streamId = await $__utils_archive_untarStream.apply(undefined, [dest, opts], { arguments: { copy: true }, result: { promise: true } })
        },
        async write(chunk) {
          if (!(chunk instanceof Uint8Array)) throw new TypeError('untarStream requires Uint8Array chunks')
          await $__utils_fs_writeStream_write.apply(undefined, [streamId, chunk.buffer, chunk.byteOffset, chunk.byteLength], { arguments: { copy: true }, result: { promise: true } })
        },
        async close() {
          if (streamId !== null) {
            await $__utils_fs_writeStream_close.apply(undefined, [streamId], { result: { promise: true } })
          }
        },
        async abort() {
          if (streamId !== null) {
            await $__utils_fs_writeStream_close.apply(undefined, [streamId], { result: { promise: true } })
          }
        }
      })
    },
  },
  cache: {
    open: async (location, name) => {
      const id = await $__utils_cache_open.apply(undefined, [location, name ?? null], { result: { promise: true } })
      return {
        set:    (k, v, ttl) => $__utils_cache_set.apply(undefined, [id, k, v, ttl ?? null], { arguments: { copy: true }, result: { promise: true } }),
        get:    (k)          => $__utils_cache_get.apply(undefined, [id, k], { result: { promise: true, copy: true } }),
        has:    (k)          => $__utils_cache_has.apply(undefined, [id, k], { result: { promise: true } }),
        delete: (k)          => $__utils_cache_delete.apply(undefined, [id, k], { result: { promise: true } }),
        clear:  ()           => $__utils_cache_clear.apply(undefined, [id], { result: { promise: true } }),
      }
    },
  },
  sqlite: {
    open: async (location, name) => {
      const id = await $__utils_sqlite_open.apply(undefined, [location, name ?? null], { result: { promise: true } })
      const db = {
        query: (sql, params = []) =>
          $__utils_sqlite_query.apply(undefined, [id, sql, params], { arguments: { copy: true }, result: { promise: true, copy: true } }),
        get: (sql, params = []) =>
          $__utils_sqlite_get.apply(undefined, [id, sql, params], { arguments: { copy: true }, result: { promise: true, copy: true } }),
        exec: (sql, params = []) =>
          $__utils_sqlite_exec.apply(undefined, [id, sql, params], { arguments: { copy: true }, result: { promise: true, copy: true } }),
        run: (sql) =>
          $__utils_sqlite_run.apply(undefined, [id, sql], { arguments: { copy: true }, result: { promise: true } }),
        transaction: async (fn) => {
          await db.exec('BEGIN')
          try { await fn(); await db.exec('COMMIT') }
          catch (e) { await db.exec('ROLLBACK'); throw e }
        },
        close: () =>
          $__utils_sqlite_close.apply(undefined, [id], { result: { promise: true } }),
      }
      return db
    },
  },
  db: {
    connect: async (connectionString) => {
      const id = await $__utils_db_connect.apply(undefined, [connectionString], { arguments: { copy: true }, result: { promise: true, copy: true } })
      const client = {
        query: (sql, params = []) =>
          $__utils_db_query.apply(undefined, [id, sql, params], { arguments: { copy: true }, result: { promise: true, copy: true } }),
        get: (sql, params = []) =>
          $__utils_db_get.apply(undefined, [id, sql, params], { arguments: { copy: true }, result: { promise: true, copy: true } }),
        exec: (sql, params = []) =>
          $__utils_db_exec.apply(undefined, [id, sql, params], { arguments: { copy: true }, result: { promise: true, copy: true } }),
        transaction: async (callback) => {
          if (typeof callback !== 'function') {
            throw new TypeError('transaction callback must be a function')
          }
          await client.exec('BEGIN')
          try {
            const result = await callback(client)
            await client.exec('COMMIT')
            return result
          } catch (err) {
            await client.exec('ROLLBACK')
            throw err
          }
        },
        close: () =>
          $__utils_db_close.apply(undefined, [id], { arguments: { copy: true }, result: { promise: true, copy: true } }),
      }
      return client
    },
  },
  crypt: {
    hash: (algorithm, data) => {
      return $__utils_crypt_hash.apply(undefined, [algorithm, data], { arguments: { copy: true }, result: { promise: true, copy: true } })
    },
    hashAsHex: (algorithm, data) => {
      return $__utils_crypt_hash_hex.apply(undefined, [algorithm, data], { arguments: { copy: true }, result: { promise: true, copy: true } })
    },
    hashAsBase64: (algorithm, data) => {
      return $__utils_crypt_hash_base64.apply(undefined, [algorithm, data], { arguments: { copy: true }, result: { promise: true, copy: true } })
    },
    uuid:         ()     => $__utils_crypt_uuid.applySync(undefined,   []),
    randomHex:    (size) => $__utils_crypt_random_hex.applySync(undefined,    [size]),
    randomBase64: (size) => $__utils_crypt_random_base64.applySync(undefined, [size]),
    randomBytes:  (size) => {
      return $__utils_crypt_random_bytes.applySync(undefined, [size], { result: { copy: true } })
    },

    hmac: (algorithm, key, data) => {
      return $__utils_crypt_hmac.apply(undefined, [algorithm, key, data], { arguments: { copy: true }, result: { promise: true, copy: true } })
    },
    hmacAsHex: (algorithm, key, data) => {
      return $__utils_crypt_hmac_hex.apply(undefined, [algorithm, key, data], { arguments: { copy: true }, result: { promise: true, copy: true } })
    },
    hmacAsBase64: (algorithm, key, data) => {
      return $__utils_crypt_hmac_base64.apply(undefined, [algorithm, key, data], { arguments: { copy: true }, result: { promise: true, copy: true } })
    },

    encrypt: (algorithm, key, iv, data) => {
      return $__utils_crypt_encrypt.apply(undefined, [algorithm, key, iv, data], { arguments: { copy: true }, result: { promise: true, copy: true } })
    },

    decrypt: (algorithm, key, iv, ciphertext) => {
      return $__utils_crypt_decrypt.apply(undefined, [algorithm, key, iv, ciphertext], { arguments: { copy: true }, result: { promise: true, copy: true } })
    },
    hashStream: (algorithm) => {
      let id = null
      return new TransformStream({
        async start() {
          id = await $__utils_crypt_hash_init.apply(undefined, [algorithm], { result: { promise: true } })
        },
        async transform(chunk, controller) {
          if (!(chunk instanceof Uint8Array)) throw new TypeError('hashStream requires Uint8Array chunks')
          const buf = chunk.slice().buffer
          await $__utils_crypt_hash_update.apply(undefined, [id, buf], { arguments: { copy: true }, result: { promise: true } })
        },
        async flush(controller) {
          const ab = await $__utils_crypt_hash_digest.apply(undefined, [id], { result: { promise: true, copy: true } })
          if (ab) controller.enqueue(new Uint8Array(ab))
        }
      })
    },
    encryptStream: (algorithm, key, iv) => {
      let id = null
      if (!(key instanceof Uint8Array) || !(iv instanceof Uint8Array)) {
        throw new TypeError('encryptStream requires Uint8Array for key and iv')
      }
      return new TransformStream({
        async start() {
          id = await $__utils_crypt_cipher_init.apply(undefined, [algorithm, key.buffer, iv.buffer, true], { arguments: { copy: true }, result: { promise: true } })
        },
        async transform(chunk, controller) {
          if (!(chunk instanceof Uint8Array)) throw new TypeError('encryptStream requires Uint8Array chunks')
          const buf = chunk.slice().buffer
          const ab = await $__utils_crypt_cipher_update.apply(undefined, [id, buf], { arguments: { copy: true }, result: { promise: true, copy: true } })
          if (ab) controller.enqueue(new Uint8Array(ab))
        },
        async flush(controller) {
          const ab = await $__utils_crypt_cipher_final.apply(undefined, [id], { result: { promise: true, copy: true } })
          if (ab) controller.enqueue(new Uint8Array(ab))
        }
      })
    },
    decryptStream: (algorithm, key, iv) => {
      let id = null
      if (!(key instanceof Uint8Array) || !(iv instanceof Uint8Array)) {
        throw new TypeError('decryptStream requires Uint8Array for key and iv')
      }
      return new TransformStream({
        async start() {
          id = await $__utils_crypt_cipher_init.apply(undefined, [algorithm, key.buffer, iv.buffer, false], { arguments: { copy: true }, result: { promise: true } })
        },
        async transform(chunk, controller) {
          if (!(chunk instanceof Uint8Array)) throw new TypeError('decryptStream requires Uint8Array chunks')
          const buf = chunk.slice().buffer
          const ab = await $__utils_crypt_cipher_update.apply(undefined, [id, buf], { arguments: { copy: true }, result: { promise: true, copy: true } })
          if (ab) controller.enqueue(new Uint8Array(ab))
        },
        async flush(controller) {
          const ab = await $__utils_crypt_cipher_final.apply(undefined, [id], { result: { promise: true, copy: true } })
          if (ab) controller.enqueue(new Uint8Array(ab))
        }
      })
    },

  },
  codec: {
    toHex: (data) => {
      const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
      let hex = ''
      for (let i = 0; i < bytes.length; i++) {
        hex += bytes[i].toString(16).padStart(2, '0')
      }
      return hex
    },
    fromHex: (hex) => {
      const len = hex.length / 2
      const bytes = new Uint8Array(len)
      for (let i = 0; i < len; i++) {
        bytes[i] = parseInt(hex.substring(i * 2, i * 2 + 2), 16)
      }
      return bytes
    },
    toBase64: (data) => {
      const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
      const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
      let result = ''
      const len = bytes.length
      for (let i = 0; i < len; i += 3) {
        const b1 = bytes[i]
        const b2 = i + 1 < len ? bytes[i + 1] : NaN
        const b3 = i + 2 < len ? bytes[i + 2] : NaN
        const enc1 = b1 >> 2
        const enc2 = ((b1 & 3) << 4) | (isNaN(b2) ? 0 : b2 >> 4)
        const enc3 = isNaN(b2) ? 64 : ((b2 & 15) << 2) | (isNaN(b3) ? 0 : b3 >> 6)
        const enc4 = isNaN(b3) ? 64 : b3 & 63
        result += chars[enc1] + chars[enc2] + (enc3 === 64 ? '=' : chars[enc3]) + (enc4 === 64 ? '=' : chars[enc4])
      }
      return result
    },
    fromBase64: (base64) => {
      const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
      const lookup = new Uint8Array(256)
      for (let i = 0; i < chars.length; i++) lookup[chars.charCodeAt(i)] = i
      const clean = base64.replace(/=/g, '')
      const len = clean.length
      const bytes = new Uint8Array(Math.floor(len * 0.75))
      let p = 0
      for (let i = 0; i < len; i += 4) {
        const w1 = lookup[clean.charCodeAt(i)]
        const w2 = i + 1 < len ? lookup[clean.charCodeAt(i + 1)] : 0
        const w3 = i + 2 < len ? lookup[clean.charCodeAt(i + 2)] : 0
        const w4 = i + 3 < len ? lookup[clean.charCodeAt(i + 3)] : 0
        bytes[p++] = (w1 << 2) | (w2 >> 4)
        if (p < bytes.length) bytes[p++] = ((w2 & 15) << 4) | (w3 >> 2)
        if (p < bytes.length) bytes[p++] = ((w3 & 3) << 6) | w4
      }
      return bytes
    },
    fromUtf8: (utf8) => new TextEncoder().encode(utf8),
    toUtf8: (data) => new TextDecoder().decode(data),
    hexEncoderStream: () => {
      return new TransformStream({
        transform(chunk, controller) {
          if (!(chunk instanceof Uint8Array)) throw new TypeError('hexEncoderStream requires Uint8Array chunks')
          let hex = ''
          for (let i = 0; i < chunk.length; i++) {
            hex += chunk[i].toString(16).padStart(2, '0')
          }
          controller.enqueue(hex)
        }
      })
    },
    hexDecoderStream: () => {
      let buffered = ''
      return new TransformStream({
        transform(chunk, controller) {
          const total = buffered + chunk
          const len = Math.floor(total.length / 2) * 2
          const hex = total.slice(0, len)
          buffered = total.slice(len)
          
          if (hex.length > 0) {
            const bytes = new Uint8Array(hex.length / 2)
            for (let i = 0; i < bytes.length; i++) {
              bytes[i] = parseInt(hex.substring(i * 2, i * 2 + 2), 16)
            }
            controller.enqueue(bytes)
          }
        },
        flush(controller) {
          if (buffered.length > 0) {
            throw new Error(`hexDecoderStream: trailing single hex character '${buffered}'`)
          }
        }
      })
    },
    base64EncoderStream: () => {
      let bufferedBytes = new Uint8Array(0)
      const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
      const encode = (bytes) => {
        let result = ''
        const len = bytes.length
        for (let i = 0; i < len; i += 3) {
          const b1 = bytes[i]
          const b2 = i + 1 < len ? bytes[i + 1] : NaN
          const b3 = i + 2 < len ? bytes[i + 2] : NaN
          const enc1 = b1 >> 2
          const enc2 = ((b1 & 3) << 4) | (isNaN(b2) ? 0 : b2 >> 4)
          const enc3 = isNaN(b2) ? 64 : ((b2 & 15) << 2) | (isNaN(b3) ? 0 : b3 >> 6)
          const enc4 = isNaN(b3) ? 64 : b3 & 63
          result += chars[enc1] + chars[enc2] + (enc3 === 64 ? '=' : chars[enc3]) + (enc4 === 64 ? '=' : chars[enc4])
        }
        return result
      }
      return new TransformStream({
        transform(chunk, controller) {
          if (!(chunk instanceof Uint8Array)) throw new TypeError('base64EncoderStream requires Uint8Array chunks')
          const total = new Uint8Array(bufferedBytes.length + chunk.length)
          total.set(bufferedBytes)
          total.set(chunk, bufferedBytes.length)
          
          const encodeLen = Math.floor(total.length / 3) * 3
          const toEncode = total.subarray(0, encodeLen)
          bufferedBytes = total.subarray(encodeLen)
          
          if (toEncode.length > 0) {
            controller.enqueue(encode(toEncode))
          }
        },
        flush(controller) {
          if (bufferedBytes.length > 0) {
            controller.enqueue(encode(bufferedBytes))
          }
        }
      })
    },
    base64DecoderStream: () => {
      let bufferedChars = ''
      const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
      const lookup = new Uint8Array(256)
      for (let i = 0; i < chars.length; i++) lookup[chars.charCodeAt(i)] = i
      const decode = (base64) => {
        const clean = base64.replace(/=/g, '')
        const len = clean.length
        const bytes = new Uint8Array(Math.floor(len * 0.75))
        let p = 0
        for (let i = 0; i < len; i += 4) {
          const w1 = lookup[clean.charCodeAt(i)]
          const w2 = i + 1 < len ? lookup[clean.charCodeAt(i + 1)] : 0
          const w3 = i + 2 < len ? lookup[clean.charCodeAt(i + 2)] : 0
          const w4 = i + 3 < len ? lookup[clean.charCodeAt(i + 3)] : 0
          bytes[p++] = (w1 << 2) | (w2 >> 4)
          if (p < bytes.length) bytes[p++] = ((w2 & 15) << 4) | (w3 >> 2)
          if (p < bytes.length) bytes[p++] = ((w3 & 3) << 6) | w4
        }
        return bytes
      }
      return new TransformStream({
        transform(chunk, controller) {
          const total = bufferedChars + chunk.replace(/\s/g, '')
          const decodeLen = Math.floor(total.length / 4) * 4
          const toDecode = total.slice(0, decodeLen)
          bufferedChars = total.slice(decodeLen)
          
          if (toDecode.length > 0) {
            controller.enqueue(decode(toDecode))
          }
        },
        flush(controller) {
          if (bufferedChars.length > 0) {
            controller.enqueue(decode(bufferedChars.padEnd(4, '=')))
          }
        }
      })
    },
  },
  ws: {
    client(url, opts) {
      const id = $__utils_ws_client.applySync(
        undefined,
        [url, opts],
        { arguments: { copy: true } },
      )
      return {
        on(event, handler) {
          const isolateHandler = event === 'error'
            ? async (errJson) => {
                let d
                try { d = JSON.parse(errJson) }
                catch { d = { message: errJson } }
                const errorObj = new Error(d.message)
                errorObj.name = 'WebSocketError'
                if (d.code) errorObj.code = d.code
                if (d.stack) errorObj.stack = d.stack
                handler(errorObj)
              }
            : event === 'binary'
            ? async (arrayBuffer) => {
                handler(new Uint8Array(arrayBuffer))
              }
            : handler
          $__utils_ws_on.applySync(undefined, [id, event, isolateHandler], {
            arguments: { reference: true },
          })
        },
        open:  ()    => $__utils_ws_open.apply(undefined,  [id],      { result: { promise: true } }),
        sendText: (msg) => $__utils_ws_send_text.apply(undefined,  [id, msg], { result: { promise: true } }),
        sendBinary: (data) => {
          if (data instanceof Uint8Array) {
            return $__utils_ws_send_binary.apply(undefined, [id, data.buffer, data.byteOffset, data.byteLength], {
              arguments: { copy: true },
              result: { promise: true }
            })
          } else if (data instanceof ArrayBuffer) {
            return $__utils_ws_send_binary.apply(undefined, [id, data, 0, data.byteLength], {
              arguments: { copy: true },
              result: { promise: true }
            })
          } else {
            throw new TypeError('sendBinary requires an ArrayBuffer or Uint8Array')
          }
        },
        close: ()    => $__utils_ws_close.apply(undefined, [id],      { result: { promise: true, copy: true } }),
        closed: ()   => $__utils_ws_closed.apply(undefined, [id],     { result: { promise: true, copy: true } }),
      }
    },
    server(portOrServer, opts = {}) {
      const isHttpSession = typeof portOrServer === 'object' && portOrServer !== null && '_httpServerId' in portOrServer
      const portOrId = isHttpSession ? portOrServer._httpServerId : portOrServer
      let resolvedPort = isHttpSession ? portOrServer.port : portOrServer

      const id = $__utils_ws_server_create.applySync(undefined, [portOrId, opts, isHttpSession], { arguments: { copy: true } })

      function makePathParams(json) {
        const obj = JSON.parse(json ?? '{}')
        return {
          get(key)  { return Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : null },
          has(key)  { return Object.prototype.hasOwnProperty.call(obj, key) },
          keys()    { return Object.keys(obj) },
        }
      }

      function makeConnHandle(connId, url, pathname, search, headersJson, pathParamsJson) {
        const searchParams = new URLSearchParams(search)
        const headers      = new Headers(JSON.parse(headersJson))
        const pathParams   = makePathParams(pathParamsJson)
        const connAbort = new AbortController()
        const connHandle = {
          get id()           { return connId },
          get url()          { return url },
          get pathname()     { return pathname },
          get searchParams() { return searchParams },
          get headers()      { return headers },
          get pathParams()   { return pathParams },
          get signal() { return connAbort.signal },
          on(event, handler) {
            const isolateHandler = event === 'error'
              ? async (errJson) => {
                  let d; try { d = JSON.parse(errJson) } catch { d = { message: errJson } }
                  const e = new Error(d.message); e.name = 'WebSocketError'; if (d.code) e.code = d.code
                  handler(e)
                }
              : event === 'binary'
              ? async (ab) => { handler(new Uint8Array(ab)) }
              : handler
            $__utils_ws_server_conn_on.applySync(undefined, [connId, event, isolateHandler], { arguments: { reference: true } })
          },
          sendText: (msg) => $__utils_ws_server_conn_send_text.apply(undefined, [connId, msg], { result: { promise: true } }),
          sendBinary: (data) => {
            if (data instanceof Uint8Array) {
              return $__utils_ws_server_conn_send_binary.apply(undefined, [connId, data.buffer, data.byteOffset, data.byteLength], { arguments: { copy: true }, result: { promise: true } })
            } else if (data instanceof ArrayBuffer) {
              return $__utils_ws_server_conn_send_binary.apply(undefined, [connId, data, 0, data.byteLength], { arguments: { copy: true }, result: { promise: true } })
            }
            throw new TypeError('sendBinary requires ArrayBuffer or Uint8Array')
          },
          close: (code, reason) => $__utils_ws_server_conn_close.apply(undefined, [connId, code ?? 1000, reason ?? ''], { result: { promise: true, copy: true } }),
          closed: () => $__utils_ws_server_conn_closed.apply(undefined, [connId], { result: { promise: true, copy: true } }),
        }
        connHandle.closed().then(() => connAbort.abort())
        return connHandle
      }

      return {
        _wsServerId: id,
        get port() { return resolvedPort },
        on(event, handler) {
          if (event === 'connection') {
            $__utils_ws_server_set_connection_handler.applySync(undefined, [id, async (connId, url, pathname, search, headersJson, pathParamsJson) => {
              handler(makeConnHandle(connId, url, pathname, search, headersJson, pathParamsJson))
            }], { arguments: { reference: true } })
          } else if (event === 'error') {
            $__utils_ws_server_set_error_handler.applySync(undefined, [id, async (errJson) => {
              let d; try { d = JSON.parse(errJson) } catch { d = { message: errJson } }
              const e = new Error(d.message); e.name = 'WebSocketError'; if (d.code) e.code = d.code
              handler(e)
            }], { arguments: { reference: true } })
          } else {
            throw new Error(`Unknown ws.server event: ${event}`)
          }
        },
        async open() {
          resolvedPort = await $__utils_ws_server_open.apply(undefined, [id], { result: { promise: true, copy: true } })
        },
        async close() {
          await $__utils_ws_server_close.apply(undefined, [id], { result: { promise: true } })
        },
        async closed() {
          await $__utils_ws_server_closed.apply(undefined, [id], { result: { promise: true } })
        },
      }
    },
  },
  time: {
    after: (ms) => $__utils_time_after_ref.apply(undefined, [ms], { result: { promise: true } }),
  },
  notify: {
    send: (title, message, opts) => $__utils_notify_send.apply(undefined, [title, message, opts], { arguments: { copy: true }, result: { promise: true, copy: true } }),
  },
  md,
  tree,
}

export const { fs, shell, section, rune, json, yaml, xml, csv, http, env, vars, os, stdin, archive, cache, sqlite, db, crypt, codec, ws, time, notify } = globalThis.utils
export { md, tree }

// ─── Global Sandbox Timers ───────────────────────────────────────────────────
const timers = new Map()
let nextTimerId = 1

globalThis.setTimeout = function(callback, delay = 0, ...args) {
  if (typeof callback !== 'function') throw new TypeError('callback must be a function')
  const id = nextTimerId++
  let active = true

  timers.set(id, {
    clear() {
      active = false
      timers.delete(id)
    }
  })

  $__utils_time_after.apply(undefined, [delay], { result: { promise: true } }).then(() => {
    if (active) {
      timers.delete(id)
      callback(...args)
    }
  })

  return id
}

globalThis.clearTimeout = function(id) {
  const timer = timers.get(id)
  if (timer) timer.clear()
}

globalThis.setInterval = function(callback, delay = 0, ...args) {
  if (typeof callback !== 'function') throw new TypeError('callback must be a function')
  const id = nextTimerId++
  let active = true

  const run = () => {
    $__utils_time_after_ref.apply(undefined, [delay], { result: { promise: true } }).then(() => {
      if (active) {
        callback(...args)
        run() // Schedule next execution
      }
    })
  }

  timers.set(id, {
    clear() {
      active = false
      timers.delete(id)
    }
  })

  run()
  return id
}

globalThis.clearInterval = function(id) {
  const timer = timers.get(id)
  if (timer) timer.clear()
}

globalThis.fetch = (input, init) => globalThis.utils.http.fetch(input, init)

const __runeKey            = typeof $__rune_key !== 'undefined' ? $__rune_key : null
const __runeLifecycle      = typeof $__rune_lifecycle !== 'undefined' ? $__rune_lifecycle : 'run'
let __runeArgsSchema     = typeof $__rune_args_schema !== 'undefined' ? JSON.parse($__rune_args_schema) : null
let __runeCommandsSchema = typeof $__rune_commands_schema !== 'undefined' ? JSON.parse($__rune_commands_schema) : null
const __runeRuntimeContext = typeof $__rune_runtime_context !== 'undefined'
  ? JSON.parse($__rune_runtime_context)
  : { lifecycle: __runeLifecycle, format: 'text', plain: false, isTTY: false }

globalThis.__crunes_createStepSignal = () => {
  const controller = new AbortController()
  globalThis.__crunes_stepSignal = controller.signal
  globalThis.__crunes_abortStep = (reason) => controller.abort(reason ?? new Error('Aborted'))
  return controller.signal
}

function __renderRuneHelp(path) {
  if (!__runeArgsSchema) return ''
  const segments = toSegments(path)
  if (segments.length === 0) {
    return formatRuneIndex(__runeArgsSchema, {
      key: __runeKey ?? 'rune',
      lifecycle: __runeLifecycle,
      repl: __runeCommandsSchema ? { commands: __runeCommandsSchema.commands ?? [] } : null,
      // Effective permissions are computed host-side and are not available
      // inside the isolate, so the batch block is omitted rather than guessed.
      includeBatch: false,
    })
  }
  const sel = selectNode(__runeArgsSchema, segments)
  if (!sel.node) {
    throw new Error(
      `rune.helpText: "${sel.failedAt}" is not a command of "${__runeKey ?? 'rune'}"` +
      `${sel.matchedPath ? ` at path "${sel.matchedPath}"` : ''}. ` +
      `Available: ${sel.candidates.length ? sel.candidates.join(', ') : '(none)'}`
    )
  }
  return formatCommandPage(sel.node, { key: __runeKey ?? 'rune', lifecycle: __runeLifecycle, path: sel.matchedPath })
}

// The host reads the schemas from the rune itself, so on its first run they arrive after this module.
globalThis.__crunes_setSchemas = ({ args, commands }) => {
  if (args !== undefined) __runeArgsSchema = JSON.parse(args)
  if (commands !== undefined) __runeCommandsSchema = JSON.parse(commands)
}

globalThis.utils.rune.key            = () => __runeKey
globalThis.utils.rune.context        = () => ({ ...__runeRuntimeContext })
globalThis.utils.rune.helpText       = (path) => __renderRuneHelp(path)
globalThis.utils.rune.helpSection    = (path) =>
  globalThis.utils.section.create('help', { type: 'markdown', content: __renderRuneHelp(path) })
globalThis.utils.rune.argsSchema     = () => __runeArgsSchema
globalThis.utils.rune.commandsSchema = () => __runeCommandsSchema?.commands ?? null

function __collectCommands(node, prefix = [], out = []) {
  for (const cmd of node?.commands ?? []) {
    const next = [...prefix, cmd.name]
    out.push(next.join(' '))
    __collectCommands(cmd, next, out)
  }
  return out
}

function __resolveSchemaNode(schema, commands) {
  let node = schema
  const options = [...(schema?.options ?? [])]
  for (const name of commands ?? []) {
    const match = node?.commands?.find(c => c.name === name)
    if (!match) break
    node = match
    options.push(...(match.options ?? []))
  }
  return { node, options }
}

/** Every key yargs-parser sets for an option: as declared, in camel case, and with hyphens. */
function __parsedSpellings(name) {
  const mixedCase = name !== name.toLowerCase() && name !== name.toUpperCase()
  const camel = (mixedCase ? name : name.toLowerCase()).replace(/-+(.)?/g, (_, c) => (c ?? '').toUpperCase())
  const hyphens = name.replace(/(?!^)[A-Z]/g, '-$&').toLowerCase()
  return [name, camel, hyphens]
}

function __allowedArgKeys(node, options) {
  const allowed = new Set(['_', '$command', '$commands', '$rest', '$raw'])
  for (const opt of options ?? []) {
    for (const part of String(opt.flags ?? '').split(',')) {
      const p = part.trim()
      const sm = p.match(/^-([a-zA-Z])$/)
      if (sm) { allowed.add(sm[1]); continue }
      const lm = p.match(/^--([a-zA-Z][a-zA-Z0-9-]*)(?:\s|$)/)
      if (lm) {
        // The parser reads --no-color as color: false, also when it is declared as --no-color.
        for (const name of lm[1].startsWith('no-') ? [lm[1], lm[1].slice(3)] : [lm[1]]) {
          for (const spelling of __parsedSpellings(name)) allowed.add(spelling)
        }
      }
    }
  }
  for (const pos of node?.positionals ?? []) {
    const m = String(pos.spec ?? '').match(/^[<\[](?:([a-zA-Z0-9_-]+?)(?:\.\.\.)?)[>\]]$/)
    if (m) allowed.add(m[1])
  }
  return allowed
}

function __errorSectionName() {
  const base = (__runeKey ?? 'rune').split(':').pop() || 'rune'
  return `${base}-error`
}

/** Marks a section as "the rune was called wrongly", which makes `crunes run` exit with status 2. */
const __usageError = { attrs: { error: 'usage' } }

globalThis.utils.rune.unknownCommand = (args, opts = {}) => {
  const schema = opts.schema ?? __runeArgsSchema
  const commands = opts.commands ?? __collectCommands(schema)
  if (!commands || commands.length === 0) return null
  if (args?.$command || !Array.isArray(args?.$rest) || args.$rest.length === 0) return null

  const input = args.$rest.join(' ')
  const prefix = __runeKey ?? 'rune'
  let hint = `\n\nRun \`${prefix} --help\` to see all commands.`
  if (opts.fuzzy !== false) {
    const cmd = input.toLowerCase()
    const tokens = cmd.split(/\s+/).filter(w => w.length > 1)
    const suggestions = commands.filter(k => {
      if (k === cmd) return true
      const kTokens = k.split(/\s+/)
      return tokens.some(w => kTokens.some(kt => {
        if (kt === w || kt.startsWith(w) || kt.includes(w)) return true
        if (w.length < 3 || Math.abs(kt.length - w.length) > 2) return false
        const dp = Array.from({ length: w.length + 1 }, (_, i) => i)
        for (let j = 1; j <= kt.length; j++) {
          let prev = dp[0]
          dp[0] = j
          for (let i = 1; i <= w.length; i++) {
            const tmp = dp[i]
            dp[i] = w[i - 1] === kt[j - 1] ? prev : 1 + Math.min(prev, dp[i], dp[i - 1])
            prev = tmp
          }
        }
        return dp[w.length] <= (w.length <= 4 ? 1 : 2)
      }))
    })
    if (suggestions.length > 0) {
      hint = `\n\nDid you mean?\n${suggestions.map(s => `  ${prefix} ${s}`).join('\n')}\n\nRun \`${prefix} --help\` to see all commands.`
    }
  }
  return globalThis.utils.section.create(__errorSectionName(), {
    type: 'markdown',
    content: `Unknown command: ${input}${hint}`,
  }, __usageError)
}

globalThis.utils.rune.unknownOptions = (args, opts = {}) => {
  const schema = opts.schema ?? __runeArgsSchema
  if (!schema || !args || typeof args !== 'object') return null
  const { node, options } = __resolveSchemaNode(schema, args.$commands ?? toSegments(args.$command))
  const allowed = __allowedArgKeys(node, options)
  const rawKeys = Object.keys(args).filter(k => !allowed.has(k))
  if (rawKeys.length === 0) return null

  const rawSet = new Set(rawKeys)
  const deduped = rawKeys.filter(k => {
    const kebab = k.replace(/([A-Z])/g, '-$1').toLowerCase()
    return kebab === k || !rawSet.has(kebab)
  })
  const formatted = deduped.map(k => (k.length === 1 ? `-${k}` : `--${k}`))
  const prefix = __runeKey ?? 'rune'
  const cmdPart = args.$command ? ` ${args.$command}` : ''
  return globalThis.utils.section.create(__errorSectionName(), {
    type: 'markdown',
    content: `Unknown option: ${formatted.join(', ')}\n\nRun \`${prefix}${cmdPart} --help\` to see valid options.`,
  }, __usageError)
}

globalThis.utils.rune.missingPositionals = (args, opts = {}) => {
  const schema = opts.schema ?? __runeArgsSchema
  if (!schema || !args || typeof args !== 'object') return null
  const { node } = __resolveSchemaNode(schema, args.$commands ?? toSegments(args.$command))
  const missing = []
  for (const pos of node?.positionals ?? []) {
    const m = String(pos.spec ?? '').match(/^<([a-zA-Z0-9_-]+?)(\.\.\.)?>$/)
    if (!m) continue
    const [, name, variadic] = m
    const val = args[name]
    if (variadic ? (!Array.isArray(val) || val.length === 0) : (val === undefined || val === '')) {
      missing.push(pos.spec)
    }
  }
  if (missing.length === 0) return null
  if (opts.help !== false && __runeArgsSchema) {
    return globalThis.utils.rune.helpSection(args.$command)
  }
  return globalThis.utils.section.create(__errorSectionName(), {
    type: 'markdown',
    content: `Missing argument: ${missing.join(', ')}`,
  }, __usageError)
}

/**
 * Runs before run(): a mistyped option must not be ignored while the rune does something else.
 * A rune without args() is left alone, and one that takes any option says so with builder.allowUnknownOptions(). --help works without being declared.
 */
const __helpSection = globalThis.utils.rune.helpSection
const __unknownOptions = globalThis.utils.rune.unknownOptions
globalThis.__crunes_checkOptions = (args) => {
  if (!__runeArgsSchema) return null
  let level = __runeArgsSchema
  let open = level.allowUnknownOptions
  for (const name of args.$commands ?? []) {
    level = level?.commands?.find(c => c.name === name)
    open ||= level?.allowUnknownOptions
  }
  if (open) return null
  const { node, options } = __resolveSchemaNode(__runeArgsSchema, args.$commands)
  const declared = __allowedArgKeys(node, options)
  if (['help', 'h'].some(k => args[k] !== undefined && args[k] !== false && !declared.has(k))) return __helpSection(args.$command)
  return __unknownOptions(args)
}

globalThis.utils.rune.guard = (args, opts = {}) => {
  const schema = opts.schema ?? __runeArgsSchema
  if (opts.unknownCommand !== false) {
    const uc = globalThis.utils.rune.unknownCommand(args, opts)
    if (uc) return uc
  }
  if (opts.help !== false && args?.help) {
    return globalThis.utils.rune.helpSection(args.$command)
  }
  if (opts.unknownOptions !== false) {
    const uo = globalThis.utils.rune.unknownOptions(args, opts)
    if (uo) return uo
  }
  const hasCommands = Array.isArray(schema?.commands) && schema.commands.length > 0
  if (opts.requireCommand !== false && hasCommands && !args?.$command) {
    return globalThis.utils.rune.helpSection()
  }
  if (opts.requiredPositionals !== false) {
    const mp = globalThis.utils.rune.missingPositionals(args, opts)
    if (mp) return mp
  }
  return null
}



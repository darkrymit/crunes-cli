// Text and compression streams, message channels, URL patterns and the smaller web interfaces. Runs
// inside the V8 isolate and is bundled into utils-bootstrap.js.

import { TransformStream } from 'web-streams-polyfill'
import { TextEncoder, TextDecoder, URL, bytesOf, structuredClone } from './web-globals.js'
import { DOMException, Event, EventTarget } from './web-events.js'
import { Response } from './web-fetch.js'

const COPIED = { arguments: { copy: true }, result: { promise: true, copy: true } }

/** The two ends every transforming class of the web standard has. */
class Transformer {
  #transform
  constructor(transformer) { this.#transform = new TransformStream(transformer) }
  get readable() { return this.#transform.readable }
  get writable() { return this.#transform.writable }
}

export class TextEncoderStream extends Transformer {
  constructor() {
    const encoder = new TextEncoder()
    // The first half of a character such as an emoji, whose second half is in the next chunk.
    let half = ''
    super({
      transform(chunk, controller) {
        const text = half + chunk
        half = /[\ud800-\udbff]$/.exec(text)?.[0] ?? ''
        const bytes = encoder.encode(half ? text.slice(0, -1) : text)
        if (bytes.length) controller.enqueue(bytes)
      },
      flush(controller) { if (half) controller.enqueue(encoder.encode(half)) },
    })
  }
  get encoding() { return 'utf-8' }
  get [Symbol.toStringTag]() { return 'TextEncoderStream' }
}

export class TextDecoderStream extends Transformer {
  #decoder
  constructor(label, options) {
    const decoder = new TextDecoder(label, options)
    super({
      transform(chunk, controller) {
        const text = decoder.decode(chunk, { stream: true })
        if (text) controller.enqueue(text)
      },
      flush(controller) {
        const rest = decoder.decode()
        if (rest) controller.enqueue(rest)
      },
    })
    this.#decoder = decoder
  }
  get encoding() { return this.#decoder.encoding }
  get fatal() { return this.#decoder.fatal }
  get ignoreBOM() { return this.#decoder.ignoreBOM }
  get [Symbol.toStringTag]() { return 'TextDecoderStream' }
}

function zipTransformer(kind, format, compress) {
  if (!['gzip', 'deflate', 'deflate-raw'].includes(String(format))) {
    throw new TypeError(`${kind}: "${format}" is not supported. Use "gzip", "deflate" or "deflate-raw".`)
  }
  const id = $__web_zip_open.applySync(undefined, [String(format), compress])
  const feed = async (bytes, controller) => {
    try {
      $__web_zip_feed.applySync(undefined, [id, bytes], { arguments: { copy: true } })
      for (let out; (out = await $__web_zip_next.apply(undefined, [id], COPIED)) !== null;) controller.enqueue(new Uint8Array(out))
    } catch (err) {
      $__web_zip_close.applySync(undefined, [id])
      throw Object.assign(new TypeError(err.message), err.code && { code: err.code })
    }
  }
  return {
    transform: (chunk, controller) => feed(bytesOf(chunk, kind).slice(), controller),
    async flush(controller) {
      await feed(null, controller)
      $__web_zip_close.applySync(undefined, [id])
    },
    cancel() { $__web_zip_close.applySync(undefined, [id]) },
  }
}

export class CompressionStream extends Transformer {
  constructor(format) { super(zipTransformer('CompressionStream', format, true)) }
  get [Symbol.toStringTag]() { return 'CompressionStream' }
}

export class DecompressionStream extends Transformer {
  constructor(format) { super(zipTransformer('DecompressionStream', format, false)) }
  get [Symbol.toStringTag]() { return 'DecompressionStream' }
}

export class MessageEvent extends Event {
  #init
  constructor(type, init = {}) {
    super(type, init)
    this.#init = init ?? {}
  }
  get data() { return this.#init.data ?? null }
  get origin() { return this.#init.origin ?? '' }
  get lastEventId() { return this.#init.lastEventId ?? '' }
  get source() { return this.#init.source ?? null }
  get ports() { return this.#init.ports ?? [] }
  get [Symbol.toStringTag]() { return 'MessageEvent' }
}

const illegal = () => { throw new TypeError('Illegal constructor') }
const CREATE = Symbol('create')
let connect

export class MessagePort extends EventTarget {
  #other = null
  // What is still to be delivered. Timers may fire in another order than they were set, so each one
  // delivers the oldest event here and not one of its own.
  #events = []
  #started = false
  #onmessage = null

  static {
    connect = () => {
      const [a, b] = [new MessagePort(CREATE), new MessagePort(CREATE)]
      a.#other = b
      b.#other = a
      return [a, b]
    }
  }

  constructor(key) {
    if (key !== CREATE) illegal()
    super()
  }

  postMessage(message, options) {
    const data = structuredClone(message, Array.isArray(options) ? { transfer: options } : options)
    const { transfer = [] } = Array.isArray(options) ? {} : options ?? {}
    if ([...transfer].includes(this)) throw new DOMException('A port cannot be sent through itself', 'DataCloneError')
    this.#other?.#queue(new MessageEvent('message', { data }))
  }

  start() {
    if (this.#started) return
    this.#started = true
    for (let i = this.#events.length; i > 0; i--) setTimeout(() => this.#deliverNext())
  }

  close() {
    const other = this.#other
    if (!other) return
    this.#other = other.#other = null
    for (const port of [this, other]) {
      const event = new Event('close')
      // What was posted before is still delivered; a port that never started has nobody waiting for that.
      if (port.#started) port.#queue(event)
      else setTimeout(() => port.dispatchEvent(event))
    }
  }

  #queue(event) {
    this.#events.push(event)
    if (this.#started) setTimeout(() => this.#deliverNext())
  }

  #deliverNext() { this.dispatchEvent(this.#events.shift()) }

  get onmessage() { return this.#onmessage }
  set onmessage(listener) {
    this.removeEventListener('message', this.#onmessage)
    this.#onmessage = typeof listener === 'function' ? listener : null
    this.addEventListener('message', this.#onmessage)
    this.start()
  }
  get [Symbol.toStringTag]() { return 'MessagePort' }
}

export class MessageChannel {
  #ports = connect()
  get port1() { return this.#ports[0] }
  get port2() { return this.#ports[1] }
  get [Symbol.toStringTag]() { return 'MessageChannel' }
}

const plain = input => typeof input === 'object' && input !== null && !(input instanceof URL) ? { ...input } : String(input)

export class URLPattern {
  #id
  #parts

  constructor(input = {}, base, options) {
    if (typeof base === 'object' && base !== null) [base, options] = [undefined, base]
    const { id, ...parts } = $__web_pattern_open.applySync(undefined, [plain(input), base === undefined ? undefined : String(base), { ignoreCase: Boolean(options?.ignoreCase) }], { arguments: { copy: true }, result: { copy: true } })
    this.#id = id
    this.#parts = parts
  }

  exec(input = {}, base) {
    return $__web_pattern_exec.applySync(undefined, [this.#id, plain(input), base === undefined ? undefined : String(base)], { arguments: { copy: true }, result: { copy: true } })
  }
  test(input, base) { return this.exec(input, base) !== null }

  get protocol() { return this.#parts.protocol }
  get username() { return this.#parts.username }
  get password() { return this.#parts.password }
  get hostname() { return this.#parts.hostname }
  get port() { return this.#parts.port }
  get pathname() { return this.#parts.pathname }
  get search() { return this.#parts.search }
  get hash() { return this.#parts.hash }
  get hasRegExpGroups() { return this.#parts.hasRegExpGroups }
  get [Symbol.toStringTag]() { return 'URLPattern' }
}

const facts = JSON.parse($__web_facts)

export class Performance extends EventTarget {
  constructor(key) {
    if (key !== CREATE) illegal()
    super()
  }
  get timeOrigin() { return facts.timeOrigin }
  now() { return $__performance_now.applySync(undefined, []) }
  toJSON() { return { timeOrigin: this.timeOrigin } }
  get [Symbol.toStringTag]() { return 'Performance' }
}
export const performance = new Performance(CREATE)

export const navigator = Object.freeze({ userAgent: facts.userAgent })

export class Crypto {
  constructor() { illegal() }
  get [Symbol.toStringTag]() { return 'Crypto' }
}
export class SubtleCrypto {
  constructor() { illegal() }
  get [Symbol.toStringTag]() { return 'SubtleCrypto' }
}
export class CryptoKey {
  constructor() { illegal() }
  get [Symbol.toStringTag]() { return 'CryptoKey' }
}
/** A key, or a pair of them, as the host describes it. */
export const asKey = key => key.privateKey
  ? { publicKey: asKey(key.publicKey), privateKey: asKey(key.privateKey) }
  : Object.setPrototypeOf(key, CryptoKey.prototype)

/** The bytes of a WebAssembly module that fetch, or anything else, answers with. */
async function moduleBytes(source) {
  const response = await source
  if (!(response instanceof Response)) throw new TypeError('WebAssembly: a Response, or a promise of one, is needed')
  if (!response.ok) throw new TypeError(`WebAssembly: the answer has status ${response.status}`)
  if (response.headers.get('content-type')?.toLowerCase() !== 'application/wasm') throw new TypeError('WebAssembly: the content type of the answer must be application/wasm')
  return response.arrayBuffer()
}
// V8's own compile() and instantiate() at times never finish inside an isolate; the constructors always do.
export const compile = async bytes => new WebAssembly.Module(bytes)
export const instantiate = async (source, imports) => {
  if (source instanceof WebAssembly.Module) return new WebAssembly.Instance(source, imports)
  const module = new WebAssembly.Module(source)
  return { module, instance: new WebAssembly.Instance(module, imports) }
}
export const compileStreaming = async source => compile(await moduleBytes(source))
export const instantiateStreaming = async (source, imports) => instantiate(await moduleBytes(source), imports)

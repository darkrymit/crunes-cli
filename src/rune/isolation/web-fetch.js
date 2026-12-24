// Headers, FormData, Request and Response as the web standards define them. Runs inside the V8 isolate
// and is bundled into utils-bootstrap.js, whose http.fetch and http.server use them.

import { ReadableStream } from 'web-streams-polyfill'
import { TextEncoder, TextDecoder, URL, URLSearchParams, bytesOf } from './web-globals.js'
import { AbortController, AbortSignal } from './web-events.js'

const encode = text => new TextEncoder().encode(text)

// Set by the class: a rune must not be able to reach it.
let blobBytes

export class Blob {
  #bytes
  #type

  static {
    blobBytes = blob => blob.#bytes
  }

  constructor(parts = [], options) {
    if (typeof parts !== 'object' || parts === null || typeof parts[Symbol.iterator] !== 'function') throw new TypeError('Blob: a list of parts is needed')
    this.#bytes = joined(Array.from(parts, part => {
      if (part instanceof Blob) return part.#bytes
      return part instanceof ArrayBuffer || ArrayBuffer.isView(part) ? bytesOf(part) : encode(part)
    }))
    const type = String(options?.type ?? '')
    this.#type = /[^\x20-\x7e]/.test(type) ? '' : type.toLowerCase()
  }

  get size() { return this.#bytes.length }
  get type() { return this.#type }
  async bytes() { return this.#bytes.slice() }
  async arrayBuffer() { return this.#bytes.slice().buffer }
  async text() { return new TextDecoder().decode(this.#bytes) }
  slice(start, end, type) { return new Blob([this.#bytes.subarray(start, end)], { type }) }
  stream() { return bytesStream(this.#bytes) }
  get [Symbol.toStringTag]() { return 'Blob' }
}

export class File extends Blob {
  #name
  #lastModified

  constructor(parts, name, options) {
    if (arguments.length < 2) throw new TypeError('File: a list of parts and a name are needed')
    super(parts, options)
    this.#name = String(name).toWellFormed()
    this.#lastModified = Math.trunc(Number(options?.lastModified ?? Date.now())) || 0
  }

  get name() { return this.#name }
  get lastModified() { return this.#lastModified }
  get [Symbol.toStringTag]() { return 'File' }
}

/** Asks for nothing until it is read, so that merely looking at a `body` does not count as reading. */
function bytesStream(bytes) {
  let at = 0
  return new ReadableStream({
    pull(controller) {
      if (at < bytes.length) controller.enqueue(bytes.slice(at, at += PIECE_BYTES))
      if (at >= bytes.length) controller.close()
    },
  }, { highWaterMark: 0 })
}
const PIECE_BYTES = 1 << 16

function joined(chunks) {
  const all = new Uint8Array(chunks.reduce((length, chunk) => length + chunk.length, 0))
  let at = 0
  for (const chunk of chunks) {
    all.set(chunk, at)
    at += chunk.length
  }
  return all
}

function headerName(name, method) {
  name = String(name)
  if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name)) throw new TypeError(`Headers.${method}: "${name}" is an invalid header name.`)
  return name.toLowerCase()
}

function headerValue(value, method) {
  value = String(value).replace(/^[\t\n\r ]+|[\t\n\r ]+$/g, '')
  if (/[\0\n\r]|[^\0-\xff]/.test(value)) throw new TypeError(`Headers.${method}: "${value}" is an invalid header value.`)
  return value
}

export class Headers {
  // Name → its value. The cookies a server sets stay apart, because one may contain a comma.
  #values = new Map()
  #cookies = []

  constructor(init) {
    if (init === null || init === undefined) return
    if (typeof init !== 'object') throw new TypeError('Headers: an object or a list of [name, value] pairs is needed')
    for (const pair of typeof init[Symbol.iterator] === 'function' ? init : Object.entries(init)) {
      const [name, value, ...rest] = pair
      if (value === undefined && [...pair].length !== 2 || rest.length) throw new TypeError('Headers: each entry must be a [name, value] pair')
      this.append(name, value)
    }
  }

  append(name, value) {
    name = headerName(name, 'append')
    value = headerValue(value, 'append')
    if (name === 'set-cookie') this.#cookies.push(value)
    else this.#values.set(name, this.#values.has(name) ? `${this.#values.get(name)}, ${value}` : value)
  }

  set(name, value) {
    name = headerName(name, 'set')
    value = headerValue(value, 'set')
    if (name === 'set-cookie') this.#cookies = [value]
    else this.#values.set(name, value)
  }

  get(name) {
    name = headerName(name, 'get')
    if (name === 'set-cookie') return this.#cookies.length ? this.#cookies.join(', ') : null
    return this.#values.get(name) ?? null
  }

  has(name) {
    name = headerName(name, 'has')
    return name === 'set-cookie' ? this.#cookies.length > 0 : this.#values.has(name)
  }

  delete(name) {
    name = headerName(name, 'delete')
    if (name === 'set-cookie') this.#cookies = []
    else this.#values.delete(name)
  }

  getSetCookie() { return [...this.#cookies] }

  *entries() {
    const all = [...this.#values, ...this.#cookies.map(cookie => ['set-cookie', cookie])]
    yield* all.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
  }
  *keys() { for (const [name] of this.entries()) yield name }
  *values() { for (const [, value] of this.entries()) yield value }
  [Symbol.iterator]() { return this.entries() }
  forEach(fn, thisArg) { for (const [name, value] of this) fn.call(thisArg, value, name, this) }
  get [Symbol.toStringTag]() { return 'Headers' }
}

/** The form as a server gets it, with the boundary its parts are divided by. */
let encodeForm

export class FormData {
  #entries = []

  #entry(method, name, value, filename) {
    if (value instanceof Uint8Array) value = new Blob([value], { type: 'application/octet-stream' })
    if (value instanceof Blob) {
      const same = value instanceof File && filename === undefined
      return { name: String(name).toWellFormed(), value: same ? value : new File([value], filename ?? 'blob', { type: value.type, lastModified: value.lastModified }) }
    }
    if (filename !== undefined) throw new TypeError(`FormData.${method}: only a Blob or a Uint8Array can have a file name`)
    return { name: String(name).toWellFormed(), value: String(value).toWellFormed() }
  }

  append(name, value, filename) { this.#entries.push(this.#entry('append', name, value, filename)) }

  set(name, value, filename) {
    const entry = this.#entry('set', name, value, filename)
    const at = this.#entries.findIndex(e => e.name === entry.name)
    if (at === -1) this.#entries.push(entry)
    else this.#entries = this.#entries.with(at, entry).filter((e, i) => i <= at || e.name !== entry.name)
  }

  get(name) { return this.#entries.find(e => e.name === String(name))?.value ?? null }
  getAll(name) { return this.#entries.filter(e => e.name === String(name)).map(e => e.value) }
  has(name) { return this.#entries.some(e => e.name === String(name)) }
  delete(name) { this.#entries = this.#entries.filter(e => e.name !== String(name)) }
  *entries() { for (const { name, value } of this.#entries) yield [name, value] }
  *keys() { for (const { name } of this.#entries) yield name }
  *values() { for (const { value } of this.#entries) yield value }
  [Symbol.iterator]() { return this.entries() }
  forEach(fn, thisArg) { for (const [name, value] of this) fn.call(thisArg, value, name, this) }
  get [Symbol.toStringTag]() { return 'FormData' }

  static {
    encodeForm = form => {
      const boundary = '----crunes-form-' + crypto.randomUUID().replaceAll('-', '')
      const lines = text => text.replace(/\r\n|\r|\n/g, '\r\n')
      const quoted = text => text.replace(/\n/g, '%0A').replace(/\r/g, '%0D').replace(/"/g, '%22')
      const parts = form.#entries.flatMap(({ name, value }) => {
        const head = `--${boundary}\r\nContent-Disposition: form-data; name="${quoted(lines(name))}"`
        return typeof value === 'string'
          ? [encode(`${head}\r\n\r\n${lines(value)}\r\n`)]
          : [encode(`${head}; filename="${quoted(value.name)}"\r\nContent-Type: ${value.type || 'application/octet-stream'}\r\n\r\n`), blobBytes(value), encode('\r\n')]
      })
      return { bytes: joined([...parts, encode(`--${boundary}--\r\n`)]), type: `multipart/form-data; boundary=${boundary}` }
    }
  }
}

/** What a body is made of, `source` being bytes or a stream, and the content type it brings along. */
function extractBody(body) {
  if (body === null || body === undefined) return { source: null }
  if (body instanceof ReadableStream) {
    if (body.locked || body._disturbed) throw new TypeError('The body is a stream that is already being read')
    return { source: body }
  }
  if (body instanceof Blob) return { source: blobBytes(body), type: body.type }
  if (body instanceof FormData) {
    const { bytes, type } = encodeForm(body)
    return { source: bytes, type }
  }
  if (body instanceof URLSearchParams) return { source: encode(String(body)), type: 'application/x-www-form-urlencoded;charset=UTF-8' }
  if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return { source: bytesOf(body).slice() }
  return { source: encode(String(body)), type: 'text/plain;charset=UTF-8' }
}

// Set by the class, for this file and http.fetch: a rune must not be able to reach them.
let hasSource
let setSource
let splitSource
/** The bytes or the stream of a request or response, or null. It counts as read from then on. */
export let takeSource

class Body {
  #source = null
  #used = false

  static {
    hasSource = body => body.#source !== null
    setSource = (body, source) => { body.#source = source }
    takeSource = body => {
      if (body.#source === null) return null
      if (body.bodyUsed || body.#source.locked) throw new TypeError('body already used')
      const source = body.#source
      body.#used = true
      if (!(source instanceof ReadableStream)) body.#source = new Uint8Array(0)
      return source
    }
    splitSource = body => {
      if (body.bodyUsed || body.#source?.locked) throw new TypeError('body already used')
      if (!(body.#source instanceof ReadableStream)) return body.#source
      const [mine, other] = body.#source.tee()
      body.#source = mine
      return other
    }
  }

  get bodyUsed() { return this.#used || Boolean(this.#source?._disturbed) }

  get body() {
    if (this.#source instanceof Uint8Array) {
      this.#source = bytesStream(this.#source)
    }
    return this.#source
  }

  async bytes() {
    const source = takeSource(this)
    if (source === null) return new Uint8Array(0)
    if (!(source instanceof ReadableStream)) return source.slice()
    const chunks = []
    const reader = source.getReader()
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return joined(chunks)
      if (!(value instanceof Uint8Array)) throw new TypeError('A body stream must give Uint8Array chunks')
      chunks.push(value)
    }
  }

  async arrayBuffer() { return (await this.bytes()).buffer }
  async text() { return new TextDecoder().decode(await this.bytes()) }
  async json() { return JSON.parse(await this.text()) }
  async blob() { return new Blob([await this.bytes()], { type: this.headers.get('content-type')?.toLowerCase().replace(/\s*;\s*/g, ';') ?? '' }) }

  async formData() {
    const type = this.headers.get('content-type') ?? ''
    const entries = await $__web_form_parse.apply(undefined, [await this.bytes(), type], { arguments: { copy: true }, result: { promise: true, copy: true } })
    const form = new FormData()
    for (const { name, value, file } of entries) {
      if (file) form.append(name, new File([file.bytes], file.name, { type: file.type }))
      else form.append(name, value)
    }
    return form
  }
}

/** The address as the rune wrote it, which permissions are matched with, and the signal it gave, if any. */
export let requestDetails

const STANDARD_METHOD = /^(delete|get|head|options|post|put)$/i

export class Request extends Body {
  #url
  #method
  #headers
  #signal
  #givenSignal
  #redirect

  constructor(input, init) {
    super()
    init ??= {}
    const from = input instanceof Request ? input : null
    if (!from && !URL.canParse(input)) throw new TypeError(`Failed to parse URL from ${input}`)
    this.#url = from ? from.#url : String(input)

    const method = String(init.method ?? from?.method ?? 'GET')
    if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(method) || /^(connect|trace|track)$/i.test(method)) throw new TypeError(`'${method}' is not a valid HTTP method.`)
    this.#method = STANDARD_METHOD.test(method) ? method.toUpperCase() : method
    this.#headers = new Headers(init.headers ?? from?.headers)

    const signal = init.signal === undefined ? from?.#givenSignal : init.signal
    if (signal && !(signal instanceof AbortSignal)) throw new TypeError('Request: signal must be an AbortSignal')
    this.#givenSignal = signal ?? null
    this.#redirect = String(init.redirect ?? from?.redirect ?? 'follow')
    if (!['follow', 'error', 'manual'].includes(this.#redirect)) throw new TypeError(`Request: redirect must be "follow", "error" or "manual", not "${this.#redirect}"`)

    const own = init.body !== null && init.body !== undefined
    if (/^(GET|HEAD)$/.test(this.#method) && (own || (from && hasSource(from)))) throw new TypeError('Request with GET/HEAD method cannot have body.')
    if (own) {
      const { source, type } = extractBody(init.body)
      setSource(this, source)
      if (type && !this.#headers.has('content-type')) this.#headers.set('content-type', type)
    } else if (from) {
      setSource(this, takeSource(from))
    }
  }

  get url() { return new URL(this.#url).href }
  get method() { return this.#method }
  get headers() { return this.#headers }
  get redirect() { return this.#redirect }
  get signal() { return this.#givenSignal ?? (this.#signal ??= new AbortController().signal) }

  clone() {
    const source = splitSource(this)
    const copy = new Request(this.#url, { method: this.#method, headers: this.#headers, signal: this.#givenSignal, redirect: this.#redirect })
    setSource(copy, source)
    return copy
  }

  static {
    requestDetails = request => ({ address: request.#url, signal: request.#givenSignal })
  }

  get [Symbol.toStringTag]() { return 'Request' }
}

/** A response that did not come from the constructor: what fetch got, or a copy. */
export let responseFrom

const NO_BODY = new Set([101, 204, 205, 304])

export class Response extends Body {
  #headers
  #meta

  constructor(body = null, init) {
    super()
    init ??= {}
    const status = init.status === undefined ? 200 : Math.trunc(Number(init.status))
    if (!(status >= 200 && status <= 599)) throw new RangeError('init["status"] must be in the range of 200 to 599, inclusive.')
    const statusText = String(init.statusText ?? '')
    if (/[^\t\x20-\x7e\x80-\xff]/.test(statusText)) throw new TypeError('Invalid statusText')
    this.#meta = { status, statusText, url: '', redirected: false, type: 'default' }
    this.#headers = new Headers(init.headers)
    const { source, type } = extractBody(body)
    if (source === null) return
    if (NO_BODY.has(status)) throw new TypeError(`Response with status ${status} cannot have a body`)
    setSource(this, source)
    if (type && !this.#headers.has('content-type')) this.#headers.set('content-type', type)
  }

  get status() { return this.#meta.status }
  get statusText() { return this.#meta.statusText }
  get ok() { return this.status >= 200 && this.status < 300 }
  get url() { return this.#meta.url }
  get redirected() { return this.#meta.redirected }
  get type() { return this.#meta.type }
  get headers() { return this.#headers }

  clone() { return responseFrom(this.#meta, this.#headers, splitSource(this)) }

  static json(data, init) {
    const text = JSON.stringify(data)
    if (text === undefined) throw new TypeError('Value is not JSON serializable')
    const headers = new Headers(init?.headers)
    if (!headers.has('content-type')) headers.set('content-type', 'application/json')
    return new Response(text, { ...init, headers })
  }

  static error() { return responseFrom({ status: 0, statusText: '', url: '', redirected: false, type: 'error' }, [], null) }

  static redirect(url, status = 302) {
    if (![301, 302, 303, 307, 308].includes(status)) throw new RangeError(`Invalid status code ${status}`)
    return new Response(null, { status, headers: { location: new URL(url).href } })
  }

  static {
    responseFrom = (meta, headers, source) => {
      const response = new Response()
      response.#meta = meta
      response.#headers = new Headers(headers)
      setSource(response, source)
      return response
    }
  }

  get [Symbol.toStringTag]() { return 'Response' }
}

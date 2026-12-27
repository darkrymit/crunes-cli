// Text, base64, cloning and URLs as the web standards define them. Runs inside the V8 isolate and is
// bundled into utils-bootstrap.js. What Node already does right is asked of the host (web-host.js);
// a call there costs far more than a small job, so short text and query strings are handled here.

import { DOMException } from './web-events.js'

export function bytesOf(data, what = 'A body') {
  if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  if (data instanceof ArrayBuffer || data instanceof SharedArrayBuffer) return new Uint8Array(data)
  throw new TypeError(`${what} needs an ArrayBuffer, a typed array or a DataView`)
}

/** Exactly the bytes of `data`: a view may cover only a part of its buffer. */
export function exactBuffer(data, what = 'crypto.subtle') {
  const bytes = bytesOf(data, what)
  return bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer
}

export class TextEncoder {
  get encoding() { return 'utf-8' }

  encode(text = '') {
    text = String(text)
    const bytes = new Uint8Array(text.length * 3)
    return bytes.slice(0, this.encodeInto(text, bytes).written)
  }

  encodeInto(text, target) {
    text = String(text).toWellFormed()
    let read = 0
    let written = 0
    while (read < text.length) {
      const code = text.codePointAt(read)
      const size = code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
      if (written + size > target.length) break
      if (size === 1) {
        target[written++] = code
      } else {
        target[written++] = [0xc0, 0xe0, 0xf0][size - 2] | (code >> (6 * (size - 1)))
        for (let rest = size - 2; rest >= 0; rest--) target[written++] = 0x80 | ((code >> (6 * rest)) & 0x3f)
      }
      read += size === 4 ? 2 : 1
    }
    return { read, written }
  }
}

/** UTF-8 text, or null when any byte does not fit: the host then replaces, refuses or waits for more. */
function decodeValidUtf8(bytes) {
  let text = ''
  for (let i = 0; i < bytes.length;) {
    const first = bytes[i++]
    if (first < 0x80) {
      text += String.fromCharCode(first)
      continue
    }
    const more = first >= 0xf0 ? 3 : first >= 0xe0 ? 2 : 1
    if (first < 0xc2 || first > 0xf4 || i + more > bytes.length) return null
    let code = first & (0x3f >> more)
    for (let n = 0; n < more; n++) {
      const next = bytes[i++]
      if ((next & 0xc0) !== 0x80) return null
      code = (code << 6) | (next & 0x3f)
    }
    if (code < [0x80, 0x800, 0x10000][more - 1] || (code >= 0xd800 && code <= 0xdfff) || code > 0x10ffff) return null
    text += String.fromCodePoint(code)
  }
  return text
}

const SHORT_TEXT = 4096
const HOST_PIECE = 1 << 20
const COPY = { arguments: { copy: true }, result: { copy: true } }

export class TextDecoder {
  #encoding
  #fatal
  #ignoreBOM
  // Both belong to the text being decoded with `stream: true`; #host is Node's decoder for it.
  #started = false
  #host = null

  constructor(label = 'utf-8', { fatal = false, ignoreBOM = false } = {}) {
    this.#encoding = label === 'utf-8' ? label : $__web_encoding_name.applySync(undefined, [String(label)])
    this.#fatal = Boolean(fatal)
    this.#ignoreBOM = Boolean(ignoreBOM)
  }

  get encoding() { return this.#encoding }
  get fatal() { return this.#fatal }
  get ignoreBOM() { return this.#ignoreBOM }

  decode(input = new Uint8Array(0), { stream = false } = {}) {
    const bytes = bytesOf(input, 'TextDecoder.decode')
    const keepBOM = this.#ignoreBOM || this.#started
    if (this.#encoding === 'utf-8' && this.#host === null && bytes.length <= SHORT_TEXT) {
      const text = decodeValidUtf8(bytes)
      if (text !== null) {
        this.#started = stream && (this.#started || bytes.length > 0)
        return !keepBOM && text.startsWith('\ufeff') ? text.slice(1) : text
      }
    }
    this.#host ??= $__web_decoder_open.applySync(undefined, [this.#encoding, this.#fatal, keepBOM])
    try {
      let text = ''
      let at = 0
      do {
        const piece = bytes.slice(at, at += HOST_PIECE)
        text += $__web_decoder_decode.applySync(undefined, [this.#host, piece, stream || at < bytes.length], COPY)
      } while (at < bytes.length)
      if (!stream) this.#host = null
      this.#started = stream
      return text
    } catch (err) {
      $__web_decoder_close.applySync(undefined, [this.#host])
      this.#host = null
      this.#started = false
      throw err
    }
  }
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const invalidCharacter = message => new DOMException(message, 'InvalidCharacterError')

export function btoa(value) {
  const text = String(value)
  let out = ''
  for (let i = 0; i < text.length; i += 3) {
    const [a, b, c] = [text.charCodeAt(i), text.charCodeAt(i + 1), text.charCodeAt(i + 2)]
    if (a > 255 || b > 255 || c > 255) {
      throw invalidCharacter('btoa: the text has characters above U+00FF. Encode it with TextEncoder first.')
    }
    const bits = (a << 16) | (b << 8) | c
    out += BASE64[bits >> 18] + BASE64[(bits >> 12) & 63]
      + (i + 1 < text.length ? BASE64[(bits >> 6) & 63] : '=')
      + (i + 2 < text.length ? BASE64[bits & 63] : '=')
  }
  return out
}

export function atob(value) {
  let text = String(value).replace(/[\t\n\f\r ]/g, '')
  if (text.length % 4 === 0) text = text.replace(/==?$/, '')
  if (text.length % 4 === 1 || /[^A-Za-z0-9+/]/.test(text)) throw invalidCharacter('atob: the text is not valid base64.')
  let out = ''
  let bits = 0
  let held = 0
  for (let i = 0; i < text.length; i++) {
    bits = ((bits << 6) | BASE64.indexOf(text[i])) & 0xffff
    held += 6
    if (held >= 8) out += String.fromCharCode((bits >> (held -= 8)) & 0xff)
  }
  return out
}

export function structuredClone(value, { transfer = [] } = {}) {
  const handedOver = [...transfer]
  if (handedOver.some(item => !(item instanceof ArrayBuffer))) {
    throw new DOMException('structuredClone: only an ArrayBuffer can be transferred.', 'DataCloneError')
  }
  let copy
  try {
    // In a list, so that a promise-like object is not awaited and an error keeps all its parts.
    copy = $__web_clone.applySync(undefined, [[value]], COPY)[0]
  } catch (err) {
    throw new DOMException(err.message, 'DataCloneError')
  }
  for (const buffer of handedOver) buffer.transfer()
  return copy
}

const encodePart = text => encodeURIComponent(text.toWellFormed())
  .replace(/%20/g, '+')
  .replace(/[!'()~]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase())

function decodePart(text) {
  text = text.replaceAll('+', ' ')
  if (!text.includes('%')) return text.toWellFormed()
  try {
    return decodeURIComponent(text).toWellFormed()
  } catch {
    const bytes = new TextEncoder().encode(text)
    let length = 0
    for (let i = 0; i < bytes.length; i++) {
      const hex = bytes[i] === 0x25 && /^[0-9a-f]{2}$/i.exec(String.fromCharCode(...bytes.subarray(i + 1, i + 3)))
      bytes[length++] = hex ? parseInt(hex[0], 16) : bytes[i]
      if (hex) i += 2
    }
    return new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes.subarray(0, length))
  }
}

function parseQuery(query) {
  return query.split('&').filter(Boolean).map(pair => {
    const at = pair.indexOf('=')
    return at === -1 ? [decodePart(pair), ''] : [decodePart(pair.slice(0, at)), decodePart(pair.slice(at + 1))]
  })
}

const wellFormed = value => String(value).toWellFormed()

// Set by the class, for URL only: a rune must not be able to reach them.
let paramsOfURL
let replacePairs

export class URLSearchParams {
  #pairs = []
  #onChange = null

  static {
    paramsOfURL = (query, onChange) => {
      const params = new URLSearchParams(query)
      params.#onChange = onChange
      return params
    }
    replacePairs = (params, query) => { params.#pairs = parseQuery(query) }
  }

  constructor(init = '') {
    if (init !== null && (typeof init === 'object' || typeof init === 'function')) {
      const list = typeof init[Symbol.iterator] === 'function'
      this.#pairs = Array.from(list ? init : Object.entries(init), pair => {
        const [name, value, ...rest] = pair
        if (rest.length || [...pair].length !== 2) throw new TypeError('URLSearchParams: each entry must be a [name, value] pair')
        return [wellFormed(name), wellFormed(value)]
      })
    } else {
      this.#pairs = parseQuery(String(init).replace(/^\?/, ''))
    }
  }

  get size() { return this.#pairs.length }

  append(name, value) {
    this.#pairs.push([wellFormed(name), wellFormed(value)])
    this.#onChange?.()
  }

  delete(name, value) {
    this.#pairs = this.#pairs.filter(pair => !matches(pair, name, value))
    this.#onChange?.()
  }

  get(name) { return this.#pairs.find(pair => matches(pair, name))?.[1] ?? null }
  getAll(name) { return this.#pairs.filter(pair => matches(pair, name)).map(pair => pair[1]) }
  has(name, value) { return this.#pairs.some(pair => matches(pair, name, value)) }

  set(name, value) {
    const first = this.#pairs.find(pair => matches(pair, name))
    if (!first) return this.append(name, value)
    first[1] = wellFormed(value)
    this.#pairs = this.#pairs.filter(pair => pair === first || !matches(pair, name))
    this.#onChange?.()
  }

  sort() {
    this.#pairs.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    this.#onChange?.()
  }

  forEach(fn, thisArg) { for (const [name, value] of this) fn.call(thisArg, value, name, this) }
  *entries() { for (let i = 0; i < this.#pairs.length; i++) yield [...this.#pairs[i]] }
  *keys() { for (const [name] of this.entries()) yield name }
  *values() { for (const [, value] of this.entries()) yield value }
  [Symbol.iterator]() { return this.entries() }
  toString() { return this.#pairs.map(([name, value]) => `${encodePart(name)}=${encodePart(value)}`).join('&') }
  get [Symbol.toStringTag]() { return 'URLSearchParams' }
}

function matches(pair, name, value) {
  return pair[0] === wellFormed(name) && (value === undefined || pair[1] === wellFormed(value))
}

export class URL {
  #parts
  #params = null

  constructor(input, base) {
    this.#parts = parseURL(input, base)
    if (!this.#parts) {
      throw Object.assign(new TypeError(`Invalid URL: ${input}`), { code: 'ERR_INVALID_URL', input: String(input) })
    }
  }

  static canParse(input, base) { return parseURL(input, base) !== null }
  static parse(input, base) { return URL.canParse(input, base) ? new URL(input, base) : null }

  get searchParams() {
    this.#params ??= paramsOfURL(this.#parts.search, () => {
      // The text of a parameter list needs no more escaping, so the host is not asked.
      const { href, hash } = this.#parts
      const query = this.#params.toString()
      const search = query && '?' + query
      this.#parts = { ...this.#parts, search, href: href.split(/[?#]/, 1)[0] + search + (href.includes('#') ? hash || '#' : '') }
    })
    return this.#params
  }

  get origin() { return this.#parts.origin }
  toString() { return this.href }
  toJSON() { return this.href }
  get [Symbol.toStringTag]() { return 'URL' }

  static {
    for (const name of ['href', 'protocol', 'username', 'password', 'host', 'hostname', 'port', 'pathname', 'search', 'hash']) {
      Object.defineProperty(URL.prototype, name, {
        enumerable: true,
        configurable: true,
        get() { return this.#parts[name] },
        set(value) {
          const parts = JSON.parse($__web_url_set.applySync(undefined, [this.#parts.href, name, String(value)]))
          if (!parts) throw Object.assign(new TypeError(`Invalid URL: ${value}`), { code: 'ERR_INVALID_URL', input: String(value) })
          this.#parts = parts
          if (this.#params && (name === 'href' || name === 'search')) replacePairs(this.#params, parts.search.slice(1))
        },
      })
    }
  }
}

function parseURL(input, base) {
  return JSON.parse($__web_url_parse.applySync(undefined, [String(input), base === undefined ? undefined : String(base)]))
}

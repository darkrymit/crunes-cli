/**
 * Global Sandbox Timing and Utility Functions
 *
 * These functions and classes are exposed globally inside the isolated-vm sandbox execution context.
 */
declare namespace globals {
  /**
   * Invokes the callback after the specified delay.
   *
   * @param callback The function to execute when the timer expires.
   * @param delay The number of milliseconds to wait before invoking the callback (default: 0).
   * @param args Additional arguments to pass to the callback.
   * @returns A unique timeout identifier.
   */
  function setTimeout(callback: (...args: any[]) => void, delay?: number, ...args: any[]): number

  /**
   * Cancels a timeout previously established by calling setTimeout().
   *
   * @param id The identifier returned by setTimeout().
   */
  function clearTimeout(id?: number): void

  /**
   * Repeatedly invokes the callback with a fixed time delay between each call.
   *
   * @param callback The function to execute at each interval.
   * @param delay The number of milliseconds to wait between executions (default: 0).
   * @param args Additional arguments to pass to the callback.
   * @returns A unique interval identifier.
   */
  function setInterval(callback: (...args: any[]) => void, delay?: number, ...args: any[]): number

  /**
   * Cancels an interval execution previously established by calling setInterval().
   *
   * @param id The identifier returned by setInterval().
   */
  function clearInterval(id?: number): void

  /**
   * High-performance string-to-UTF-8 encoder.
   */
  class TextEncoder {
    /** Always "utf-8". */
    readonly encoding: string
    /**
     * Encodes a string into raw UTF-8 bytes.
     *
     * @param str The string to encode.
     */
    encode(str?: string): Uint8Array
    /**
     * Encodes as much of a string as fits into an existing array.
     *
     * @param str The string to encode.
     * @param target The array to fill.
     */
    encodeInto(str: string, target: Uint8Array): { read: number; written: number }
  }

  /**
   * Decodes bytes into a string.
   */
  class TextDecoder {
    /** The name of the encoding, such as "utf-8" or "windows-1252" (which "latin1" stands for). */
    readonly encoding: string
    /** Whether bytes that do not fit the encoding throw a TypeError; otherwise they become "\uFFFD". */
    readonly fatal: boolean
    /** Whether a byte order mark at the start is kept in the text; otherwise it is dropped. */
    readonly ignoreBOM: boolean
    /**
     * Creates a new TextDecoder.
     *
     * @param label The encoding (default: "utf-8"), such as "latin1", "utf-16le" or "windows-1251".
     */
    constructor(label?: string, options?: { fatal?: boolean; ignoreBOM?: boolean })
    /**
     * Decodes bytes into a string.
     *
     * @param bytes The raw binary bytes.
     * @param options With `stream: true`, more bytes follow: a character cut off at the end waits for them. Call decode() without it after the last piece.
     */
    decode(bytes?: ArrayBuffer | ArrayBufferView, options?: { stream?: boolean }): string
  }

  /** Decodes base64 into a string with one character per byte. Throws an InvalidCharacterError when the text is not base64. */
  function atob(base64: string): string

  /** Encodes a string as base64, one byte per character. Throws an InvalidCharacterError for characters above U+00FF. */
  function btoa(text: string): string

  /**
   * Copies a value with everything inside it: dates, maps, sets, typed arrays, errors and references to itself.
   * Throws a DataCloneError for functions and symbols.
   *
   * @param options `transfer` lists the ArrayBuffers to move instead of copy; they are empty afterwards.
   */
  function structuredClone<T>(value: T, options?: { transfer?: ArrayBuffer[] }): T

  /**
   * Represents the signal object of an AbortController.
   */
  class AbortSignal {
    /** Whether the signal has been aborted. */
    readonly aborted: boolean
    addEventListener(type: 'abort', listener: () => void): void
    removeEventListener(type: 'abort', listener: () => void): void
    dispatchEvent(event: { type: string }): void
    /** Creates a signal that aborts after the given number of milliseconds. */
    static timeout(ms: number): AbortSignal
  }

  /**
   * Provides an AbortSignal that can be used to abort one or more operations.
   */
  class AbortController {
    /** The associated AbortSignal. */
    readonly signal: AbortSignal
    abort(): void
  }

  /** A reader returned by ReadableStream.getReader(). */
  interface ReadableStreamDefaultReader<R = any> {
    /** Resolves when the stream closes or errors. */
    readonly closed: Promise<void>
    /** Read the next chunk. Returns { value, done }. */
    read(): Promise<ReadableStreamReadResult<R>>
    /** Cancel the stream with an optional reason. */
    cancel(reason?: any): Promise<void>
    /** Release the lock on the stream, allowing another reader to acquire it. */
    releaseLock(): void
  }

  interface ReadableStreamReadResult<T> {
    value: T | undefined
    done: boolean
  }

  /** A writer returned by WritableStream.getWriter(). */
  interface WritableStreamDefaultWriter<W = any> {
    /** Resolves when the stream closes or errors. */
    readonly closed: Promise<void>
    /** The number of chunks that can be written before back-pressure applies. */
    readonly desiredSize: number | null
    /** Resolves when it is appropriate to write (i.e. no back-pressure). */
    readonly ready: Promise<void>
    /** Abort the stream with an optional reason. */
    abort(reason?: any): Promise<void>
    /** Close the stream. */
    close(): Promise<void>
    /** Release the lock on the stream. */
    releaseLock(): void
    /** Write a chunk. */
    write(chunk: W): Promise<void>
  }

  class ReadableStream<R = any> {
    constructor(underlyingSource?: object, strategy?: object)
    readonly locked: boolean
    cancel(reason?: any): Promise<void>
    getReader(): ReadableStreamDefaultReader<R>
    pipeTo(dest: WritableStream<R>, options?: { preventClose?: boolean; preventAbort?: boolean; preventCancel?: boolean }): Promise<void>
    pipeThrough<T>(transform: TransformStream<R, T>, options?: { preventClose?: boolean; preventAbort?: boolean; preventCancel?: boolean }): ReadableStream<T>
    [Symbol.asyncIterator](): AsyncIterableIterator<R>
  }

  class WritableStream<W = any> {
    constructor(underlyingSink?: object, strategy?: object)
    readonly locked: boolean
    abort(reason?: any): Promise<void>
    close(): Promise<void>
    getWriter(): WritableStreamDefaultWriter<W>
  }

  class TransformStream<I = any, O = any> {
    constructor(transformer?: object, writableStrategy?: object, readableStrategy?: object)
    readonly readable: ReadableStream<O>
    readonly writable: WritableStream<I>
  }

  interface ByteLengthQueuingStrategy {
    readonly highWaterMark: number
    readonly size: Function
  }

  interface CountQueuingStrategy {
    readonly highWaterMark: number
    readonly size: Function
  }

  /**
   * Transforms a string ReadableStream to a UTF-8 byte ReadableStream.
   */
  class TextEncoderStream {
    readonly readable: ReadableStream<Uint8Array>
    readonly writable: WritableStream<string>
  }

  /**
   * Transforms a UTF-8 byte ReadableStream to a string ReadableStream.
   */
  class TextDecoderStream {
    constructor(label?: string, options?: { fatal?: boolean })
    readonly readable: ReadableStream<string>
    readonly writable: WritableStream<Uint8Array>
  }

  class Blob {
    constructor(parts?: (string | Uint8Array | Blob | ArrayBuffer)[], options?: { type?: string })
    /** Total byte length of the blob. */
    readonly size: number
    /** MIME type of the blob. */
    readonly type: string
    text(): Promise<string>
    arrayBuffer(): Promise<ArrayBuffer>
    slice(start?: number, end?: number, contentType?: string): Blob
  }

  class Headers {
    constructor(init?: Record<string, string> | [string, string][] | Headers)
    get(name: string): string | null
    set(name: string, value: string): void
    has(name: string): boolean
    append(name: string, value: string): void
    delete(name: string): void
    entries(): IterableIterator<[string, string]>
    keys(): IterableIterator<string>
    values(): IterableIterator<string>
    forEach(fn: (value: string, key: string) => void): void
    [Symbol.iterator](): IterableIterator<[string, string]>
  }

  class FormData {
    constructor()
    append(name: string, value: string | Uint8Array | Blob, filename?: string): void
    get(name: string): string | Blob | null
    getAll(name: string): (string | Blob)[]
    has(name: string): boolean
    set(name: string, value: string | Uint8Array | Blob, filename?: string): void
    delete(name: string): void
    entries(): IterableIterator<[string, string | Blob]>
  }

  class URLSearchParams {
    constructor(init?: string | Record<string, string> | Iterable<[string, string]>)
    /** The number of entries. */
    readonly size: number
    append(name: string, value: string): void
    get(name: string): string | null
    getAll(name: string): string[]
    has(name: string, value?: string): boolean
    set(name: string, value: string): void
    delete(name: string, value?: string): void
    /** Sorts the entries by name; entries with the same name keep their order. */
    sort(): void
    forEach(fn: (value: string, name: string, params: URLSearchParams) => void): void
    toString(): string
    entries(): IterableIterator<[string, string]>
    keys(): IterableIterator<string>
    values(): IterableIterator<string>
    [Symbol.iterator](): IterableIterator<[string, string]>
  }

  /** A web address. Every part except `origin` and `searchParams` can be set. */
  class URL {
    /** Throws a TypeError when the address is not valid. */
    constructor(input: string | URL, base?: string | URL)
    static canParse(input: string | URL, base?: string | URL): boolean
    /** Like the constructor, but null when the address is not valid. */
    static parse(input: string | URL, base?: string | URL): URL | null
    href: string
    protocol: string
    username: string
    password: string
    host: string
    hostname: string
    port: string
    pathname: string
    search: string
    hash: string
    readonly origin: string
    /** The query; changes to it change the address too. */
    readonly searchParams: URLSearchParams
    toString(): string
    toJSON(): string
  }

  /** Options accepted by http.fetch() and global fetch(). */
  interface RequestInit {
    method?: string
    headers?: Record<string, string> | Headers
    body?: string | Uint8Array | ReadableStream<Uint8Array> | FormData | URLSearchParams | Blob
    signal?: AbortSignal
  }

  /** HTTP response — returned by http.fetch() and constructed by http.server() request handlers. */
  class Response {
    constructor(
      body?: string | Uint8Array | ReadableStream<Uint8Array> | Blob | null,
      init?: { status?: number; statusText?: string; headers?: Record<string, string> | Headers }
    )
    readonly ok: boolean
    readonly status: number
    readonly statusText: string
    readonly headers: Headers
    readonly bodyUsed: boolean
    /** The response body as a ReadableStream, or null if there is no body. */
    readonly body: ReadableStream<Uint8Array> | null
    text(): Promise<string>
    json(): Promise<unknown>
    blob(): Promise<Blob>
  }

  class Request {
    constructor(input: string | Request, init?: RequestInit)
    readonly url: string
    readonly method: string
    readonly headers: Headers
    /** The request body as a ReadableStream, or null if there is no body. */
    readonly body: ReadableStream<Uint8Array> | null
    readonly bodyUsed: boolean
    text(): Promise<string>
    json(): Promise<unknown>
    blob(): Promise<Blob>
  }

  /**
   * Makes an HTTP request. Requires `http.fetch:<METHOD>::<url>` permission.
   * Aligns with the Web Fetch API. Also available as `utils.http.fetch()`.
   *
   * @param input Request URL string or Request object.
   * @param init Request options.
   */
  function fetch(input: string | Request, init?: RequestInit): Promise<Response>

  /** Minimal section shape created by section.create() and returned or accepted by rune APIs. */
  interface RuneSection {
    name: string
    data: {
      type: string
      content?: string
      root?: object
      columns?: string[]
      rows?: unknown[][]
      pairs?: [string, unknown][]
      items?: string[]
      lang?: string
      value?: unknown
    }
    title?: string
    attrs?: Record<string, string>
  }

  /** Partial console shim available in the rune sandbox. */
  interface Console {
    /** Writes a log message. Emits { type: 'log', level: 'log' }. */
    log(...args: any[]): void
    /** Writes a warning message. Emits { type: 'log', level: 'warn' }. */
    warn(...args: any[]): void
    /** Writes an error message. Emits { type: 'log', level: 'error' }. */
    error(...args: any[]): void
  }

  /** Pre-injected console shim. Routes output through the crunes event pipeline. */
  const console: Console

  /** Structured logger available globally in the rune sandbox. */
  interface Logger {
    /** Emit an info-level log event. */
    info(message: string, meta?: Record<string, unknown>): void
    /** Emit a warn-level log event. */
    warn(message: string, meta?: Record<string, unknown>): void
    /** Emit an error-level log event. */
    error(message: string, meta?: Record<string, unknown>): void
    /** Emit a debug-level log event. */
    debug(message: string, meta?: Record<string, unknown>): void
  }

  /** Pre-injected structured logger. Emits { type: 'log', level, message, meta? } events.
   *  Available globally — no import required. */
  const logger: Logger

  interface CryptoKey {
    readonly type: 'public' | 'private' | 'secret'
    readonly extractable: boolean
    readonly algorithm: object
    readonly usages: string[]
  }

  interface CryptoKeyPair {
    readonly privateKey: CryptoKey
    readonly publicKey: CryptoKey
  }

  type JsonWebKey = Record<string, unknown>

  interface SubtleCrypto {
    digest(algorithm: string | object, data: ArrayBuffer | Uint8Array): Promise<ArrayBuffer>
    sign(algorithm: string | object, key: CryptoKey, data: ArrayBuffer | Uint8Array): Promise<ArrayBuffer>
    verify(algorithm: string | object, key: CryptoKey, signature: ArrayBuffer | Uint8Array, data: ArrayBuffer | Uint8Array): Promise<boolean>
    encrypt(algorithm: string | object, key: CryptoKey, data: ArrayBuffer | Uint8Array): Promise<ArrayBuffer>
    decrypt(algorithm: string | object, key: CryptoKey, data: ArrayBuffer | Uint8Array): Promise<ArrayBuffer>
    generateKey(algorithm: object, extractable: boolean, keyUsages: string[]): Promise<CryptoKey | CryptoKeyPair>
    importKey(format: string, keyData: ArrayBuffer | Uint8Array | JsonWebKey, algorithm: string | object, extractable: boolean, keyUsages: string[]): Promise<CryptoKey>
    exportKey(format: 'raw' | 'pkcs8' | 'spki', key: CryptoKey): Promise<ArrayBuffer>
    exportKey(format: 'jwk', key: CryptoKey): Promise<JsonWebKey>
    deriveKey(algorithm: object, baseKey: CryptoKey, derivedKeyAlgorithm: object, extractable: boolean, keyUsages: string[]): Promise<CryptoKey>
    deriveBits(algorithm: object, baseKey: CryptoKey, length: number): Promise<ArrayBuffer>
    wrapKey(format: string, key: CryptoKey, wrappingKey: CryptoKey, wrapAlgorithm: string | object): Promise<ArrayBuffer>
    unwrapKey(format: string, wrappedKey: ArrayBuffer | Uint8Array, unwrappingKey: CryptoKey, unwrapAlgorithm: string | object, unwrappedKeyAlgorithm: string | object, extractable: boolean, keyUsages: string[]): Promise<CryptoKey>
  }

  interface Crypto {
    readonly subtle: SubtleCrypto
    getRandomValues<T extends ArrayBufferView>(array: T): T
    randomUUID(): string
  }

  /** The Web Crypto API — available globally without import. Compatible with npm packages using crypto.subtle.* */
  const crypto: Crypto
}

// Top-level type aliases so rune API .d.ts files can reference these types
// without namespace qualification.
type AbortSignal = globals.AbortSignal
type AbortController = globals.AbortController
type ReadableStream<R = any> = globals.ReadableStream<R>
type WritableStream<W = any> = globals.WritableStream<W>
type TransformStream<I = any, O = any> = globals.TransformStream<I, O>
type ByteLengthQueuingStrategy = globals.ByteLengthQueuingStrategy
type CountQueuingStrategy = globals.CountQueuingStrategy
type Blob = globals.Blob
type Headers = globals.Headers
type FormData = globals.FormData
type URLSearchParams = globals.URLSearchParams
type Request = globals.Request
type ReadableStreamDefaultReader<R = any> = globals.ReadableStreamDefaultReader<R>
type WritableStreamDefaultWriter<W = any> = globals.WritableStreamDefaultWriter<W>
type Response = globals.Response
type RuneSection = globals.RuneSection
type CryptoKey = globals.CryptoKey
type CryptoKeyPair = globals.CryptoKeyPair
type SubtleCrypto = globals.SubtleCrypto
type Crypto = globals.Crypto
type JsonWebKey = globals.JsonWebKey

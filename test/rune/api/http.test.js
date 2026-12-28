import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createServer } from 'http'
import fs from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { createHttpUtils, FetchError } from '../../../src/rune/api/http.js'
import { PermissionError } from '../../../src/rune/permissions/permissions.js'
import { runRuneInIsolate } from '../../../src/rune/isolation/runner.js'

function makeResponse({ ok = true, status = 200, statusText = 'OK', headers = {}, body = '' } = {}) {
  const bodyBytes = typeof body === 'string' ? new TextEncoder().encode(body) : body
  return {
    ok,
    status,
    statusText,
    headers: new Headers(headers),
    arrayBuffer: vi.fn().mockResolvedValue(bodyBytes.buffer),
    body: { [Symbol.asyncIterator]: async function*() { yield bodyBytes } },
  }
}

describe('createHttpUtils', () => {
  beforeEach(() => { vi.stubGlobal('fetch', vi.fn()) })
  afterEach(() => { vi.unstubAllGlobals() })

  it('returns raw response object', async () => {
    const mockRes = makeResponse({ body: 'hello' })
    globalThis.fetch.mockResolvedValue(mockRes)
    const { fetch } = createHttpUtils(null)
    const res = await fetch('https://example.com')
    expect(res.ok).toBe(true)
    expect(res.status).toBe(200)
  })

  it('throws FetchError (a TypeError) on network failure', async () => {
    globalThis.fetch.mockRejectedValue(new TypeError('fetch failed'))
    const { fetch } = createHttpUtils(null)
    let err
    try { await fetch('https://example.com') } catch (e) { err = e }
    expect(err).toBeInstanceOf(FetchError)
    expect(err).toBeInstanceOf(TypeError)
  })

  describe('a server that does not answer', () => {
    const never = (_url, { signal }) => new Promise((_res, rej) => {
      signal.addEventListener('abort', () => rej(new Error('aborted')))
    })

    it('is given up on, with a message that shows how to wait longer', async () => {
      globalThis.fetch.mockImplementation(never)
      const { fetch } = createHttpUtils(null, { answerLimitMs: 50 })
      await expect(fetch('https://example.com/path?key=secret')).rejects.toThrow(/^No answer from example\.com after 0\.05s\. .*AbortSignal\.timeout/)
    })

    it('is waited for as long as the caller\'s own signal allows', async () => {
      globalThis.fetch.mockImplementation(never)
      const { fetch } = createHttpUtils(null, { answerLimitMs: 50 })
      const started = Date.now()
      await expect(fetch('https://example.com', { signal: AbortSignal.timeout(300) })).rejects.toThrow('aborted')
      expect(Date.now() - started).toBeGreaterThan(250)
    })
  })

  it('a download that has started may take longer than the limit', async () => {
    vi.unstubAllGlobals()
    const server = createServer((_req, res) => { res.write('first '); setTimeout(() => res.end('second'), 1500) })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    const { fetch } = createHttpUtils(null, { answerLimitMs: 1000 })
    const res = await fetch(`http://127.0.0.1:${server.address().port}/`)
    expect(await res.text()).toBe('first second')
    server.close()
  })

  it('throws FetchError when signal is already aborted', async () => {
    const ctrl = new AbortController()
    ctrl.abort()
    globalThis.fetch.mockImplementation((_url, { signal }) =>
      new Promise((_res, rej) => {
        if (signal && signal.aborted) return rej(new Error('aborted'))
        signal.addEventListener('abort', () => rej(new Error('aborted')))
      })
    )
    const { fetch } = createHttpUtils(null)
    await expect(fetch('https://example.com', { signal: ctrl.signal })).rejects.toThrow(FetchError)
  })

  it('throws FetchError when signal aborts mid-flight', async () => {
    const ctrl = new AbortController()
    globalThis.fetch.mockImplementation((_url, { signal }) =>
      new Promise((_res, rej) => signal.addEventListener('abort', () => rej(new Error('aborted'))))
    )
    const { fetch } = createHttpUtils(null)
    const promise = fetch('https://example.com', { signal: ctrl.signal })
    ctrl.abort()
    await expect(promise).rejects.toThrow(FetchError)
  })

  it('FetchError carries the original error as cause', async () => {
    const cause = new TypeError('fetch failed')
    globalThis.fetch.mockRejectedValue(cause)
    const { fetch } = createHttpUtils(null)
    let err
    try { await fetch('https://example.com') } catch (e) { err = e }
    expect(err).toBeInstanceOf(FetchError)
    expect(err.cause).toBe(cause)
  })

  it('calls checkPermission with fetch capability and METHOD:url', async () => {
    globalThis.fetch.mockResolvedValue(makeResponse())
    const check = vi.fn()
    const { fetch } = createHttpUtils(check)
    await fetch('https://example.com', { method: 'POST' })
    expect(check).toHaveBeenCalledWith('http.fetch', 'POST::https://example.com')
  })

  it('skips checkPermission when null', async () => {
    globalThis.fetch.mockResolvedValue(makeResponse())
    const { fetch } = createHttpUtils(null)
    await expect(fetch('https://example.com')).resolves.toBeDefined()
  })

  it('propagates PermissionError from checkPermission', async () => {
    const check = () => { throw new PermissionError('http.fetch', 'GET::https://example.com') }
    const { fetch } = createHttpUtils(check)
    await expect(fetch('https://example.com')).rejects.toThrow(PermissionError)
  })

  it('passes method, headers, body to underlying fetch', async () => {
    globalThis.fetch.mockResolvedValue(makeResponse())
    const { fetch } = createHttpUtils(null)
    await fetch('https://example.com', {
      method: 'POST',
      headers: { 'X-Key': 'val' },
      body: 'data',
    })
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'https://example.com',
      expect.objectContaining({ method: 'POST', headers: { 'X-Key': 'val' }, body: 'data' }),
    )
  })

  it('defaults method to GET', async () => {
    globalThis.fetch.mockResolvedValue(makeResponse())
    const { fetch } = createHttpUtils(null)
    await fetch('https://example.com')
    expect(globalThis.fetch).toHaveBeenCalledWith(
      'https://example.com',
      expect.objectContaining({ method: 'GET' }),
    )
  })

  it('supports multipart upload with ordered array', async () => {
    globalThis.fetch.mockResolvedValue(makeResponse({ body: 'uploaded' }))
    const { fetch } = createHttpUtils(null)
    const arrayBody = [
      { name: 'field1', value: 'hello' },
      { name: 'file1', value: new Uint8Array([1, 2, 3]), filename: 'test.bin', contentType: 'application/octet-stream' }
    ]
    await fetch('https://example.com', { method: 'POST', body: arrayBody })
    expect(globalThis.fetch).toHaveBeenCalled()
    const callArgs = globalThis.fetch.mock.calls[0][1]
    expect(callArgs.body).toBeInstanceOf(globalThis.FormData)
    expect(callArgs.body.get('field1')).toBe('hello')
    const filePart = callArgs.body.get('file1')
    expect(filePart).toBeInstanceOf(globalThis.Blob)
  })
})

describe('createHttpUtils — streaming and new body types', () => {
  beforeEach(() => { vi.stubGlobal('fetch', vi.fn()) })
  afterEach(() => { vi.unstubAllGlobals() })

  it('returns raw response (no body consumed)', async () => {
    const mockRes = {
      ok: true, status: 200, statusText: 'OK',
      headers: new Headers({ 'content-type': 'text/plain' }),
      arrayBuffer: vi.fn().mockResolvedValue(new TextEncoder().encode('hi').buffer),
      body: { [Symbol.asyncIterator]: async function*() { yield new TextEncoder().encode('hi') } },
    }
    globalThis.fetch.mockResolvedValue(mockRes)
    const { fetch } = createHttpUtils(null)
    const res = await fetch('https://example.com')
    expect(res.arrayBuffer).toBeDefined()
    expect(mockRes.arrayBuffer).not.toHaveBeenCalled()
  })

  it('passes Uint8Array body to underlying fetch', async () => {
    globalThis.fetch.mockResolvedValue({
      ok: true, status: 200, statusText: 'OK',
      headers: new Headers(),
      arrayBuffer: vi.fn().mockResolvedValue(new ArrayBuffer(0)),
      body: { [Symbol.asyncIterator]: async function*() {} },
    })
    const { fetch } = createHttpUtils(null)
    const bytes = new Uint8Array([1, 2, 3])
    await fetch('https://example.com', { method: 'POST', body: bytes })
    const callBody = globalThis.fetch.mock.calls[0][1].body
    expect(callBody).toBeInstanceOf(Uint8Array)
  })
})

describe('fetch inside the isolate', () => {
  let server, port, tmpDir

  beforeEach(async () => {
    server = createServer((_req, res) => { res.statusCode = 204; res.end() })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    port = server.address().port
    tmpDir = await fs.mkdtemp(path.join(tmpdir(), 'crunes-http-test-'))
  })

  afterEach(async () => {
    await new Promise(resolve => server.close(resolve))
    await fs.rm(tmpDir, { recursive: true, force: true })
  })

  it('reads a response without a body (204) as an empty string', async () => {
    const runeFile = path.join(tmpDir, 'fetch-204.js')
    await fs.writeFile(runeFile, `
      export async function run() {
        const res = await fetch('http://127.0.0.1:${port}/')
        return { status: res.status, text: await res.text() }
      }
    `, 'utf8')
    const res = await runRuneInIsolate(runeFile, { allow: ['http.fetch:**'], deny: [] }, [], tmpDir)
    expect(res).toEqual({ status: 204, text: '' })
  })
})

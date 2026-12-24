import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { makeProject, runeEntry, runePath } from './helpers.js'

// The names in WinterTC's Minimum Common Web API (ECMA-429, 2025), and one check for what most of them must do.
// The same code runs in plain Node, so a check that fails there is a mistake in the check and not in crunes.
const NAMES = `
  AbortController AbortSignal Event EventTarget CustomEvent ErrorEvent MessageChannel MessageEvent MessagePort PromiseRejectionEvent DOMException
  Headers Request Response FormData Blob File CompressionStream DecompressionStream ByteLengthQueuingStrategy CountQueuingStrategy
  ReadableByteStreamController ReadableStream ReadableStreamBYOBReader ReadableStreamBYOBRequest ReadableStreamDefaultController
  ReadableStreamDefaultReader TransformStream TransformStreamDefaultController WritableStream WritableStreamDefaultController
  WritableStreamDefaultWriter TextDecoder TextDecoderStream TextEncoder TextEncoderStream URL URLSearchParams URLPattern Crypto CryptoKey SubtleCrypto
  Performance WebAssembly.Global WebAssembly.Instance WebAssembly.Memory WebAssembly.Module WebAssembly.Table WebAssembly.Tag WebAssembly.Exception
  WebAssembly.CompileError WebAssembly.LinkError WebAssembly.RuntimeError globalThis atob btoa clearTimeout clearInterval navigator.userAgent onerror
  onunhandledrejection onrejectionhandled queueMicrotask reportError self setTimeout setInterval structuredClone fetch console crypto performance
  WebAssembly.compile WebAssembly.compileStreaming WebAssembly.instantiate WebAssembly.instantiateStreaming WebAssembly.JSTag WebAssembly.validate
`.trim().split(/\s+/)

/** Node 24 lacks these as well. Documented in the sandbox page of the crunes knowledge base. */
const MISSING = ['ErrorEvent', 'PromiseRejectionEvent', 'onerror', 'onunhandledrejection', 'onrejectionhandled', 'reportError', 'self']

const CODE = String.raw`
const NAMES = ${JSON.stringify(NAMES)}
const has = n => { let o = globalThis; for (const k of n.split('.')) { if (o == null || !(k in Object(o))) return false; o = o[k] } return true }
const bytes = (...a) => new Uint8Array(a)
const throws = (f, name) => { try { f(); return false } catch (e) { return !name || e.name === name } }
const read = async s => { const out = []; for (const r = s.getReader();;) { const { done, value } = await r.read(); if (done) return out; out.push(value) } }
const T = {
  'structuredClone keeps Date': () => structuredClone(new Date(5)).getTime() === 5,
  'structuredClone keeps Map and Set': () => structuredClone(new Map([[1, new Set([2])]])).get(1).has(2),
  'structuredClone keeps bytes': () => structuredClone(bytes(1, 2)) instanceof Uint8Array,
  'structuredClone keeps undefined': () => 'a' in structuredClone({ a: undefined }),
  'structuredClone handles loops': () => { const o = {}; o.o = o; const c = structuredClone(o); return c.o === c },
  'structuredClone refuses functions': () => throws(() => structuredClone(() => 1), 'DataCloneError'),
  'btoa refuses non-latin1': () => throws(() => btoa('€')),
  'atob refuses bad input': () => throws(() => atob('a*b')),
  'atob ignores spaces': () => atob(' SGk= ') === 'Hi',
  'TextDecoder latin1': () => new TextDecoder('latin1').decode(bytes(233)) === 'é',
  'TextDecoder utf-16le': () => new TextDecoder('utf-16le').decode(bytes(72, 0)) === 'H',
  'TextDecoder drops the BOM': () => new TextDecoder().decode(bytes(239, 187, 191, 72)) === 'H',
  'TextDecoder replaces bad bytes': () => new TextDecoder().decode(bytes(255, 72)) === '\ufffdH',
  'TextDecoder fatal refuses bad bytes': () => throws(() => new TextDecoder('utf-8', { fatal: true }).decode(bytes(255))),
  'TextDecoder continues across chunks': () => { const d = new TextDecoder(); return d.decode(bytes(226, 130), { stream: true }) + d.decode(bytes(172)) === '€' },
  'TextEncoder encodeInto': () => new TextEncoder().encodeInto('hé', new Uint8Array(8)).written === 3,
  'URL parts and resolution': () => new URL('../x?y=1#z', 'https://u:p@a.com:8080/b/c').href === 'https://u:p@a.com:8080/x?y=1#z',
  'URL foreign names': () => new URL('https://münchen.de/').hostname === 'xn--mnchen-3ya.de',
  'URL.canParse': () => URL.canParse('https://a') && !URL.canParse('x'),
  'URL searchParams writes back': () => { const u = new URL('https://a/?b=1'); u.searchParams.append('c', 'd e'); return u.href === 'https://a/?b=1&c=d+e' },
  'URLSearchParams sort, size, has value': () => { const p = new URLSearchParams('b=2&a=1'); p.sort(); return p.toString() === 'a=1&b=2' && p.size === 2 && p.has('a', '1') && !p.has('a', '2') },
  'Headers ignore case and join': () => { const h = new Headers({ A: '1' }); h.append('a', '2'); return h.get('A') === '1, 2' },
  'Headers getSetCookie': () => { const h = new Headers(); h.append('set-cookie', 'a'); h.append('set-cookie', 'b'); return h.getSetCookie().length === 2 },
  'Response.json helper': async () => (await Response.json({ a: 1 }).json()).a === 1 && Response.json({}).headers.get('content-type') === 'application/json',
  'Response body reads once': async () => { const r = new Response('x'); await r.text(); try { await r.text(); return false } catch { return r.bodyUsed } },
  'Response clone': async () => { const r = new Response('x'), c = r.clone(); return (await r.text()) + (await c.text()) === 'xx' },
  'Request keeps method and body': async () => { const r = new Request('https://a/', { method: 'POST', body: 'b' }); return r.method === 'POST' && await r.text() === 'b' },
  'FormData in a Response': async () => { const f = new FormData(); f.append('a', 'b'); return (await new Response(f).text()).includes('name="a"') },
  'Blob slice and text': async () => await new Blob(['ab', bytes(99)]).slice(1).text() === 'bc',
  'Blob stream': async () => (await read(new Blob(['ab']).stream())).length > 0,
  'File name and type': () => { const f = new File(['a'], 'n.txt', { type: 'text/plain' }); return f.name === 'n.txt' && f.size === 1 && f instanceof Blob },
  'AbortSignal.timeout': async () => { const s = AbortSignal.timeout(5); await new Promise(r => setTimeout(r, 60)); return s.aborted && s.reason.name === 'TimeoutError' },
  'AbortSignal.any': () => { const c = new AbortController(); const s = AbortSignal.any([c.signal]); c.abort('why'); return s.aborted && s.reason === 'why' },
  'abort reason is an AbortError': () => { const c = new AbortController(); c.abort(); return c.signal.reason.name === 'AbortError' && throws(() => c.signal.throwIfAborted(), 'AbortError') },
  'EventTarget once and preventDefault': () => { const t = new EventTarget(); let n = 0; t.addEventListener('x', e => { n++; e.preventDefault() }, { once: true }); const a = t.dispatchEvent(new Event('x', { cancelable: true })); t.dispatchEvent(new Event('x')); return n === 1 && a === false },
  'stream: async loop': async () => { let n = 0; for await (const v of new ReadableStream({ start(c) { c.enqueue(1); c.enqueue(2); c.close() } })) n += v; return n === 3 },
  'stream: tee and from': async () => { const [a, b] = ReadableStream.from([1, 2]).tee(); return (await read(a)).length + (await read(b)).length === 4 },
  'stream: pipe through text decoder': async () => (await read(new Blob(['h€']).stream().pipeThrough(new TextDecoderStream()))).join('') === 'h€',
  'gzip and back': async () => (await read(new Blob(['hi']).stream().pipeThrough(new CompressionStream('gzip')).pipeThrough(new DecompressionStream('gzip')).pipeThrough(new TextDecoderStream()))).join('') === 'hi',
  'crypto randomUUID and getRandomValues': () => /^[0-9a-f-]{36}$/.test(crypto.randomUUID()) && crypto.getRandomValues(new Uint8Array(4)).length === 4,
  'crypto digest': async () => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(1)))[0] === 75,
  'crypto sign and verify': async () => { const k = await crypto.subtle.generateKey({ name: 'HMAC', hash: 'SHA-256' }, true, ['sign', 'verify']); return crypto.subtle.verify('HMAC', k, await crypto.subtle.sign('HMAC', k, bytes(1)), bytes(1)) },
  'crypto encrypt and decrypt': async () => { const k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']); const iv = crypto.getRandomValues(new Uint8Array(12)); return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, k, await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, bytes(7))))[0] === 7 },
  'timers pass arguments and clear': async () => { let v = 0; setTimeout((a, b) => { v += a + b }, 1, 2, 3); clearTimeout(setTimeout(() => { v = 99 }, 1)); await new Promise(r => setTimeout(r, 60)); return v === 5 },
  'performance.timeOrigin': () => typeof performance.timeOrigin === 'number' && performance.now() >= 0,
}
const report = async () => {
  const failed = []
  for (const [name, check] of Object.entries(T)) {
    let result
    try { result = await check() } catch (e) { result = e.name + ': ' + e.message }
    if (result !== true) failed.push(name + ' (' + result + ')')
  }
  return JSON.stringify({ missing: NAMES.filter(name => !has(name)), checks: Object.keys(T).length, failed })
}`

let project
afterEach(() => project?.cleanup())

describe('the web standard', () => {
  it('is there in a sandboxed rune, apart from the names that are documented as missing', () => {
    project = makeProject({
      '.crunes/config.json': { runes: { web: runeEntry('web') } },
      [runePath('web')]: `${CODE}\nexport const run = report`,
    })
    const { stdout, report } = project.run(['run', 'web'])
    expect(JSON.parse(stdout), report).toEqual({ missing: MISSING, checks: 45, failed: [] })
  })

  it('is checked by code that plain Node passes', () => {
    project = makeProject({ 'node.mjs': `${CODE}\nconsole.log(await report())` })
    const { stdout, stderr } = spawnSync(process.execPath, ['--no-warnings', path.join(project.dir, 'node.mjs')], { encoding: 'utf8', timeout: 30_000 })
    expect(JSON.parse(stdout), stderr).toMatchObject({ failed: [] })
  })
})

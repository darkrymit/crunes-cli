import { describe, it, expect } from 'vitest'
import { gzipSync } from 'node:zlib'
import { sandboxTools } from './same-as-node.js'

const { inSandbox, sameAsNode } = sandboxTools(['shell.run:**'])

const READ = `
  const read = async s => { const o = []; for (const r = s.getReader();;) { const { done, value } = await r.read(); if (done) return o; o.push(value) } }
  const bytes = async s => new Response(s).bytes()
  const from = (...parts) => new ReadableStream({ start(c) { for (const p of parts) c.enqueue(p); c.close() } });`

describe('Blob and File', () => {
  it('behave like Node', async () => {
    await sameAsNode(`${READ}
      const b = new Blob(['aж', new Uint8Array([49, 50, 51]).subarray(1), new DataView(new ArrayBuffer(4), 1, 2), new Uint8Array([52]).buffer, new Blob(['z']), 5, null], { type: 'Text/PLAIN' })
      const slices = [[], [1], [-3], [1, -1], [5, 2], [0, 99], [NaN, 3]].map(a => b.slice(...a).size)
      const f = new File(['a'], 'n\\u00fc.txt', { lastModified: 5, type: 'x/y' })
      return [b.size, b.type, [...await b.bytes()], (await b.arrayBuffer()).byteLength, await b.text(), slices, b.slice(0, 1).type, b.slice(0, 1, 'A/b').type, String(b), (await bytes(b.stream())).length,
        [f.name, f.lastModified, f.type, f.size, String(f), f instanceof Blob, f.slice(0) instanceof File, Math.abs(new File([], 'x').lastModified - Date.now()) < 1000],
        attempt(() => new File(['a'])), attempt(() => new Blob('text')), attempt(() => new Blob(5)), new Blob([], { type: 'é' }).type, new Blob().size]`)
  })

  it('come out of a form as files', async () => {
    await sameAsNode(`
      const f = new FormData(), file = new File(['1'], 'a.txt', { type: 'x/y', lastModified: 7 })
      f.append('blob', new Blob(['b'], { type: 'q/r' })); f.append('named', new Blob(['b']), 'other'); f.append('file', file); f.append('renamed', file, 'new.txt')
      const show = form => [...form].map(([k, v]) => [k, v instanceof File, v.name, v.type, v.size])
      return [show(f), f.get('file') === file, f.get('renamed').lastModified, show(await new Response(f).formData())]`)
  })
})

describe('text streams', () => {
  it('keep characters whole and tell their encoding', async () => {
    await sameAsNode(`${READ}
      const enc = async (...p) => [...await bytes(from(...p).pipeThrough(new TextEncoderStream()))]
      const d = new TextDecoderStream('utf-16le', { ignoreBOM: true })
      return [await enc('a\\ud83d', '\\ude42', 'b'), await enc('\\ud83d'), await enc('\\ud83d', 'x'), await enc('', 'ü', 5), (await read(from(new Uint8Array([72]), new Uint8Array([0, 105]), new Uint8Array([0])).pipeThrough(d))).join(''),
        d.encoding, d.fatal, d.ignoreBOM, new TextEncoderStream().encoding, await settle(() => read(from(new Uint8Array([0xe2])).pipeThrough(new TextDecoderStream('utf-8', { fatal: true })))), attempt(() => new TextDecoderStream('nope'))]`)
  })
})

describe('compression', () => {
  it('packs and unpacks every format, in pieces and in bulk', async () => {
    await sameAsNode(`${READ}
      const out = [], big = new Uint8Array(3e6).map((_, i) => (i * i) >> 7)
      for (const f of ['gzip', 'deflate', 'deflate-raw']) {
        const packed = await bytes(from(big.subarray(0, 1e6), big.subarray(1e6, 1e6), big.subarray(1e6)).pipeThrough(new CompressionStream(f)))
        const small = Array.from({ length: Math.ceil(packed.length / 5000) }, (_, i) => packed.subarray(i * 5000, (i + 1) * 5000))
        const back = await bytes(from(...small).pipeThrough(new DecompressionStream(f)))
        out.push(f, packed.length < big.length, back.length, back.every((b, i) => b === big[i]))
      }
      return out`)
  })

  it('refuses what is not compressed data, as Node does', async () => {
    const gz = JSON.stringify([...gzipSync('hello')])
    await sameAsNode(`${READ}
      const gz = new Uint8Array(${gz}), open = (...p) => settle(async () => (await new Response(from(...p).pipeThrough(new DecompressionStream('gzip'))).text()))
      return [await open(gz), await open(gz, gz), await open(gz, new Uint8Array([1, 2, 3])), await open(gz.subarray(0, 12)), await open(new Uint8Array([1, 2, 3, 4])), await open(), attempt(() => new CompressionStream('nope')), attempt(() => new DecompressionStream())]`)
  })

  it('cannot fill more than the memory of the rune', async () => {
    const bomb = gzipSync(Buffer.alloc(400e6)).toString('base64')
    await expect(inSandbox(`return String((await new Response(new Response(Uint8Array.from(atob('${bomb}'), c => c.charCodeAt(0))).body.pipeThrough(new DecompressionStream('gzip'))).bytes()).length)`)).rejects.toThrow(/memory|allocation/)
  }, 30_000)
})

describe('messages, patterns and names', () => {
  it('MessageChannel copies, keeps order, waits for a listener and closes', async () => {
    await sameAsNode(`
      const { port1, port2 } = new MessageChannel(), log = [], wait = () => new Promise(r => setTimeout(r, 40)), sent = { d: new Date(5) }
      port2.postMessage(sent); port2.postMessage(2); sent.d = 0; await wait()
      port1.onmessage = e => log.push(e.data.d instanceof Date ? e.data.d.getTime() : e.data, e.type, e instanceof MessageEvent, e.target === port1); await wait()
      const b = new ArrayBuffer(4); port2.postMessage(b, [b]); await wait()
      log.push(b.byteLength, attempt(() => port2.postMessage(() => 1))); port1.addEventListener('close', () => log.push('closed')); port2.close(); await wait(); port2.postMessage('late'); await wait()
      return [log.map(x => x instanceof ArrayBuffer ? x.byteLength : x), attempt(() => new MessagePort()), new MessageEvent('m', { data: 1, origin: 'o' }).origin, new MessageEvent('m').data]`)
  })

  // Timers in the sandbox now and then fire in another order than they were set. Here they always do.
  it('MessageChannel keeps the order when timers do not, and closes after the last message', async () => {
    expect(await inSandbox(`const out = []
      for (const listenAfter of [0, 2, 5]) {
        const held = []
        globalThis.setTimeout = callback => { held.push(callback) }
        const { port1, port2 } = new MessageChannel(), got = []
        port1.addEventListener('close', () => got.push('closed'))
        for (let n = 0; n <= 5; n++) {
          if (n === listenAfter) port1.onmessage = e => got.push(e.data)
          if (n < 5) port2.postMessage(n)
        }
        port2.close()
        while (held.length) held.pop()()
        out.push(got.join())
      }
      return out.join(' ')`)).toBe(Array(3).fill('0,1,2,3,4,closed').join(' '))
  })

  it('URLPattern matches like Node', async () => {
    await sameAsNode(`
      const make = (...a) => attempt(() => { const p = new URLPattern(...a); return [p.protocol, p.hostname, p.port, p.pathname, p.search, p.hash, p.hasRegExpGroups] })
      const p = new URLPattern({ pathname: '/a/:id(\\\\d+)/:rest*' }), q = new URLPattern('https://*.x.com/:p?q=*')
      return [make({ pathname: '/a/:id' }), make('/a/*', 'https://x.y:81'), make('/a'), make({ pathname: '/(' }), make(), p.exec('http://h/a/7/b/c'), p.exec({ pathname: '/a/7' }), p.exec('http://h/a/x'), q.test('https://b.x.com/1?q=2'), q.test(new URL('https://b.x.com/1?q=2')), q.test('nope'), new URLPattern({ pathname: '/Ab' }, { ignoreCase: true }).test({ pathname: '/aB' })]`)
  })

  it('crypto keys and the rest have the classes of Node', async () => {
    await sameAsNode(`
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']), key = await crypto.subtle.importKey('raw', new Uint8Array(16), 'AES-GCM', true, ['encrypt'])
      const wasm = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]), answer = type => new Response(wasm, { headers: { 'content-type': type } })
      return [crypto instanceof Crypto, crypto.subtle instanceof SubtleCrypto, pair.publicKey instanceof CryptoKey, pair.privateKey.type, key instanceof CryptoKey, key.algorithm.length, performance instanceof Performance, Math.abs(performance.timeOrigin + performance.now() - Date.now()) < 5000, typeof navigator.userAgent,
        attempt(() => new Crypto()), attempt(() => new CryptoKey()), attempt(() => new Performance()), [crypto, crypto.subtle, key, performance].map(String), new ReadableStream().getReader() instanceof ReadableStreamDefaultReader,
        await WebAssembly.compileStreaming(answer('application/wasm')) instanceof WebAssembly.Module, (await WebAssembly.instantiateStreaming(Promise.resolve(answer('application/wasm')))).instance instanceof WebAssembly.Instance, await settle(() => WebAssembly.compileStreaming(answer('text/plain')))]`)
  })
})

describe('programs', () => {
  const node = JSON.stringify(process.execPath)
  const SHELL = { imports: 'import { shell } from "@utils"' }

  it('text that arrives in pieces keeps its characters, for listeners and for readers', async () => {
    const program = JSON.stringify(`${node} -e "const b=Buffer.from('ж€🙂');let i=0;const n=()=>{if(i<b.length){process.stdout.write(b.subarray(i,++i));setTimeout(n,25)}};n()"`)
    expect(await inSandbox(`
      const s = shell.spawn(${program}); let heard = '', pulled = ''; s.stdout.on('data', c => { heard += c }); s.open()
      for await (const c of s.stdout) pulled += c
      return heard + ' ' + pulled`, SHELL)).toBe('ж€🙂 ж€🙂')
  })

  // Long enough to arrive in several pieces; the start moves where they are cut.
  it('shell.exec keeps characters whole in output and errors', async () => {
    const program = start => `${node} -e "const t='${start}'+'Привіт, світе! 🙂 '.repeat(20000);process.stdout.write(t);process.stderr.write(t)"`
    expect(await inSandbox(`const out = []
      for (const cmd of ${JSON.stringify(['', 'a', 'ab', 'abc'].map(program))}) { const r = await shell.exec(cmd); for (const t of [r.stdout, r.stderr]) out.push(t.length > 300000 && !t.includes('\\ufffd')) }
      return out.join()`, SHELL)).toBe(Array(8).fill(true).join())
  })

  it('shell.exec gets exactly the bytes of a view as input', async () => {
    const program = JSON.stringify(`${node} -e "process.stdin.pipe(process.stdout)"`)
    expect(await inSandbox(`const b = new TextEncoder().encode('XXhelloXX'); const out = []
      for (const stdin of [b.subarray(2, 7), new DataView(b.buffer, 2, 5)]) out.push((await shell.exec(${program}, { stdin })).stdout)
      return out.join()`, SHELL)).toBe('hello,hello')
  })
})

it('WebAssembly always finishes, also many times in a row', async () => {
  await sameAsNode(`
    const empty = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])
    for (let i = 0; i < 300; i++) { await WebAssembly.compile(empty); await WebAssembly.instantiate(empty) }
    // One function "f" that calls the imported m.g and adds 1.
    const adds = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 127, 2, 7, 1, 1, 109, 1, 103, 0, 0, 3, 2, 1, 0, 7, 5, 1, 1, 102, 0, 1, 10, 9, 1, 7, 0, 16, 0, 65, 1, 106, 11])
    const imports = { m: { g: () => 41 } }, both = await WebAssembly.instantiate(adds, imports), alone = await WebAssembly.instantiate(both.module, imports)
    return [both.instance.exports.f(), alone instanceof WebAssembly.Instance, alone.exports.f(), await settle(() => WebAssembly.compile(new Uint8Array([1, 2, 3]))), await settle(() => WebAssembly.instantiate(adds)), await settle(() => WebAssembly.compile('text'))]`)
}, 10_000)

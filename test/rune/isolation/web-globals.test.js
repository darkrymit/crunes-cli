import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { join } from 'node:path'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { runRuneInIsolate } from '../../../src/rune/isolation/runner.js'

let tmp
let count = 0
beforeAll(async () => { tmp = await mkdtemp(join(tmpdir(), 'crunes-web-')) })
afterAll(async () => { await rm(tmp, { recursive: true, force: true }) })

async function inSandbox(body, opts) {
  const file = join(tmp, `rune-${count++}.js`)
  await writeFile(file, `export async function run() { ${body} }`)
  return runRuneInIsolate(file, { allow: [], deny: [] }, [], tmp, opts)
}

const AsyncFunction = (async () => {}).constructor

/** Runs the same code in the sandbox and in plain Node: Node is the measure of what is right. */
async function sameAsNode(body) {
  const code = `
    const attempt = f => { try { return f() } catch (e) { return 'throws ' + e.name } }
    const show = v => JSON.stringify(v)
    return show(await (async () => { ${body} })())`
  const expected = await new AsyncFunction(code)()
  expect(await inSandbox(code)).toBe(expected)
  return JSON.parse(expected)
}

describe('crypto.subtle uses exactly the bytes it is given', () => {
  const hex = 'const hex = b => Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, "0")).join("");'
  const part = 'const part = new Uint8Array([9, 9, 1, 2, 3, 9]).subarray(2, 5), whole = new Uint8Array([1, 2, 3]);'

  it('hashes a part of an array, a DataView and a wider typed array like Node', async () => {
    const [ofPart, ofWhole] = await sameAsNode(`${hex} ${part}
      const all = [part, whole, whole.buffer, new DataView(part.buffer, 2, 3), new Uint16Array([1, 2, 3, 4]).subarray(1, 3), new Uint8Array(4).subarray(2, 2)]
      return Promise.all(all.map(async d => hex(await crypto.subtle.digest('SHA-256', d))))`)
    expect(ofPart).toBe(ofWhole)
  })

  it('imports, signs, verifies, encrypts, decrypts and unwraps with parts of arrays', async () => {
    const result = await sameAsNode(`${hex} ${part}
      const padded = b => { const a = new Uint8Array(b.byteLength + 7); a.set(new Uint8Array(b), 3); return a.subarray(3, 3 + b.byteLength) }
      const secret = Uint8Array.from({ length: 32 }, (_, i) => i)
      const mac = await crypto.subtle.importKey('raw', padded(secret.buffer), { name: 'HMAC', hash: 'SHA-256' }, true, ['sign', 'verify'])
      const signature = await crypto.subtle.sign('HMAC', mac, part)
      const aes = await crypto.subtle.importKey('raw', padded(secret.buffer), 'AES-GCM', true, ['encrypt', 'decrypt', 'wrapKey', 'unwrapKey'])
      const iv = padded(new Uint8Array(12).fill(5).buffer)
      const box = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, part)
      const open = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aes, padded(box))
      const wrapped = await crypto.subtle.wrapKey('raw', mac, aes, { name: 'AES-GCM', iv })
      const again = await crypto.subtle.unwrapKey('raw', padded(wrapped), aes, { name: 'AES-GCM', iv }, { name: 'HMAC', hash: 'SHA-256' }, true, ['sign'])
      return [hex(signature), await crypto.subtle.verify('HMAC', mac, padded(signature), whole), hex(box), hex(open), hex(await crypto.subtle.exportKey('raw', again))]`)
    expect(result[1]).toBe(true)
    expect(result[3]).toBe('010203')
  })
})

describe('TextDecoder and TextEncoder', () => {
  it('reads other encodings and names them like Node', async () => {
    const [latin] = await sameAsNode(`
      const bytes = new Uint8Array([233, 0, 72, 0, 128])
      return ['latin1', 'utf-16le', 'utf-16be', 'windows-1251', 'UTF8', ' utf-8 ', 'nope'].map(l => attempt(() => { const d = new TextDecoder(l); return [d.encoding, d.decode(bytes)] }))`)
    expect(latin).toEqual(['windows-1252', 'é\0H\0€'])
  })

  it('treats broken, overlong and cut-off UTF-8 like Node', async () => {
    await sameAsNode(`
      const samples = [[255, 72], [0xc0, 0x80], [0xc1, 0xbf], [0xe0, 0x80, 0x80], [0xed, 0xa0, 0x80], [0xf0, 0x80, 0x80, 0x80], [0xf4, 0x90, 0x80, 0x80], [0xf5, 0x80], [0xe2, 0x82], [0xe2, 0x28, 0xa1], [0x80], [0xef, 0xbb, 0xbf, 72], [0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf], [0xef, 0xbb, 0xbf, 255], [0xf0, 0x9f, 0x99, 0x82], [0xd0, 0x96], []]
      return samples.flatMap(s => [{}, { fatal: true }, { ignoreBOM: true }].map(o => attempt(() => new TextDecoder('utf-8', o).decode(new Uint8Array(s)))))`)
  })

  it('continues across pieces, wherever the text is cut', async () => {
    await sameAsNode(`
      const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('aж€🙂'), 0xef, 0xbb, 0xbf, 255, 0xe2])
      const out = []
      for (const size of [1, 2, 3, 5]) for (const o of [{}, { ignoreBOM: true }]) {
        const d = new TextDecoder('utf-8', o)
        for (let round = 0; round < 2; round++) {
          for (let i = 0; i < bytes.length; i += size) out.push(d.decode(bytes.subarray(i, i + size), { stream: true }))
          out.push(d.decode())
        }
      }
      const f = new TextDecoder('utf-8', { fatal: true })
      out.push(attempt(() => f.decode(new Uint8Array([0xe2]), { stream: true })), attempt(() => f.decode()), f.decode(new Uint8Array([72])))
      return out`)
  })

  it('reads long text, also when a character falls on a border', async () => {
    await sameAsNode(`
      const long = 'x' + '€'.repeat(800000)
      const back = new TextDecoder().decode(new TextEncoder().encode(long))
      return [back.length, back === long]`)
  })

  it('takes buffers and views, and refuses anything else', async () => {
    await sameAsNode(`
      const b = new Uint8Array([65, 66, 67, 68])
      return [b.buffer, b.subarray(1, 3), new DataView(b.buffer, 2), new Uint16Array(b.buffer), undefined, 'text', null].map(v => attempt(() => new TextDecoder().decode(v)))`)
  })

  it('encodes every kind of character, also into an array that is too small', async () => {
    await sameAsNode(`
      const e = new TextEncoder(), text = 'aж€🙂\\ud800b\\udc00'
      const into = n => { const a = new Uint8Array(n); return [e.encodeInto(text, a), [...a]] }
      return [[...e.encode(text)], [...e.encode()], e.encoding, ...Array.from({ length: 20 }, (_, n) => into(n))]`)
  })

  it('keeps a character that is split between two chunks of a stream', async () => {
    expect(await inSandbox(`
      const bytes = new TextEncoder().encode('h€й')
      const s = new ReadableStream({ start(c) { for (const b of bytes) c.enqueue(new Uint8Array([b])); c.close() } })
      const r = s.pipeThrough(new TextDecoderStream()).getReader(); let t = ''
      for (;;) { const { done, value } = await r.read(); if (done) return t; t += value }`)).toBe('h€й')
  })
})

describe('atob and btoa', () => {
  it('convert and refuse like Node', async () => {
    await sameAsNode(`
      const all = String.fromCharCode(...Array.from({ length: 256 }, (_, i) => i))
      const good = [btoa(all), atob(btoa(all)) === all, btoa(''), btoa('a'), btoa('ab'), btoa('abc'), btoa(12)]
      const bad = ['€', 'a\\u0100'].map(t => attempt(() => btoa(t)))
      const read = [' SGk= ', 'SGk', 'SG\\nk=', 'a*b', 'a', 'SGk==', 'SG=k', '=', '', 'YQ==', 'YQ=', 'YR==', '-_8='].map(t => attempt(() => atob(t)))
      return [good, bad, read]`)
  })
})

describe('structuredClone', () => {
  it('keeps what JSON would lose', async () => {
    await sameAsNode(`
      const from = { date: new Date(5), map: new Map([[1, new Set([2])]]), bytes: new Uint8Array([1, 2, 3]).subarray(1), none: undefined, big: 5n, re: /x/gi, nan: NaN, holes: [1, , 3], then: 1 }
      from.self = from
      const c = structuredClone(from)
      const e = structuredClone(new RangeError('no', { cause: new Date(7) }))
      return [c !== from, c.date.getTime(), c.map.get(1).has(2), c.bytes instanceof Uint8Array, [...c.bytes], 'none' in c, String(c.big), String(c.re), Number.isNaN(c.nan), 1 in c.holes, c.self === c,
        e instanceof RangeError, e.message, e.cause instanceof Date, structuredClone(3), structuredClone(null), structuredClone(undefined) === undefined]`)
  })

  it('refuses functions and symbols, and moves a transferred buffer', async () => {
    await sameAsNode(`
      const b = new Uint8Array([1, 2]).buffer
      const moved = structuredClone({ b }, { transfer: [b] })
      return [attempt(() => structuredClone(() => 1)), attempt(() => structuredClone({ f() {} })), attempt(() => structuredClone(Symbol('s'))), attempt(() => structuredClone(1, { transfer: [{}] })), moved.b.byteLength, b.byteLength]`)
  })
})

describe('URL', () => {
  const parts = 'const parts = u => ["href", "protocol", "username", "password", "host", "hostname", "port", "pathname", "search", "hash", "origin"].map(k => u[k]);'

  it('parses and resolves like Node', async () => {
    const [foreign] = await sameAsNode(`${parts}
      return [['https://münchen.de/ä b?q=ü#z'], ['../x?y=1#z', 'https://u:p@a.com:8080/b/c'], ['HTTP://EXAMPLE.com:80/a/./b/../c'], ['file:///C:/a b.txt'], ['data:text/plain,hi there'], ['mailto:a@b.c'], ['//x.y/z', 'https://a'], ['?q', 'https://a/b?c#d'], ['https://[::1]:3000/'], ['https://a/?#'], ['x'], [''], ['https://a:99999'], ['/x', 'nope']]
        .map(args => attempt(() => [parts(new URL(...args)), URL.canParse(...args), String(URL.parse(...args)), JSON.stringify(new URL(...args))]))`)
    expect(foreign[0][5]).toBe('xn--mnchen-3ya.de')
  })

  it('takes changes like Node, and ignores the ones that make no sense', async () => {
    await sameAsNode(`${parts}
      const changes = [['protocol', 'http'], ['protocol', 'nope:'], ['username', 'ä'], ['password', 'p w'], ['host', 'b.de:81'], ['hostname', 'münchen.de'], ['port', '443'], ['port', 'x'], ['pathname', 'a b'], ['search', 'x=ü'], ['search', ''], ['hash', 'h h'], ['hash', ''], ['href', 'https://new/'], ['href', 'nope']]
      return changes.map(([k, v]) => attempt(() => { const u = new URL('https://a.com/p?q=1#h'); u.searchParams; u[k] = v; return [parts(u), String(u.searchParams)] }))`)
  })

  it('keeps the address and its searchParams together', async () => {
    await sameAsNode(`
      const out = []
      for (const start of ['https://a/?b=1', 'https://a/p?x=%20y#h', 'https://a/#', 'https://a/?#', 'https://a']) {
        const u = new URL(start), p = u.searchParams
        p.append('c', "d e&'ü(~)*"); out.push(u.href, u.search)
        p.sort(); p.set('c', '2'); out.push(u.href)
        for (const k of [...p.keys()]) p.delete(k)
        out.push(u.href, u.search, u.hash)
        u.search = '?n=1&n=2'; out.push(p.getAll('n'), p === u.searchParams)
      }
      return out`)
  })

  it('says which address is wrong', async () => {
    expect(await inSandbox('try { new URL("nope") } catch (e) { return [e instanceof TypeError, e.code, e.message].join() }')).toBe('true,ERR_INVALID_URL,Invalid URL: nope')
  })
})

describe('URLSearchParams', () => {
  it('reads and writes like Node', async () => {
    await sameAsNode(`
      const inputs = ['a=1&b=2&a=3', '?x=a+b%20c', '%', 'a=%ff&b=%zz%41', 'a=%EF%BB%BFx', '=v', 'k', 'a==b', '&&', '', '??a', { a: 1, b: 'ü' }, [['a', 'b'], ['a', 'c']], new Map([['m', 1]]), undefined, null, 12, new URLSearchParams('z=1'), [['a']], [['a', 'b', 'c']], 'e=🙂\\ud800']
      return inputs.map(i => attempt(() => { const p = new URLSearchParams(i); return [String(p), [...p], p.size] }))`)
  })

  it('changes and looks up like Node', async () => {
    await sameAsNode(`
      const p = new URLSearchParams('b=1&a=2&b=3&a=1'), out = []
      const seen = []; p.forEach((v, k, all) => seen.push([k, v, all === p]))
      out.push(seen, p.has('a', '1'), p.has('a', '9'), p.has('c'), p.get('c'), p.get('b'), p.getAll('a'))
      p.sort(); out.push(String(p)); p.delete('b', '1'); out.push(String(p)); p.set('a', 'x'); out.push(String(p)); p.set('n', 0); out.push(String(p), [...p.values()])
      return out`)
  })
})

describe('Buffer', () => {
  it('is not there, so a package that looks for it takes its other way', async () => {
    expect(await inSandbox('return typeof Buffer + ("Buffer" in globalThis)')).toBe('undefinedfalse')
  })

  it('names the replacement when a rune uses it', async () => {
    await expect(inSandbox('return Buffer.from("x").toString("hex")')).rejects.toThrow(/Buffer is not defined\. .*TextEncoder.*codec/)
  })
})

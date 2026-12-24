import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createServer } from 'node:http'
import { sandboxTools } from './same-as-node.js'

const { inSandbox, sameAsNode } = sandboxTools(['http.fetch:*::**', 'shell.run:**'])

let server
let url
let requests = 0
beforeAll(async () => {
  server = createServer((req, res) => {
    requests++
    if (req.url === '/moved') return res.writeHead(302, { location: '/echo' }).end()
    if (req.url === '/empty') return res.writeHead(204).end()
    if (req.url === '/broken') { res.write('part'); return setTimeout(() => res.destroy(), 20) }
    res.setHeader('set-cookie', ['a=1; Expires=Wed, 01 Jan 2031 00:00:00 GMT', 'b=2'])
    res.setHeader('x-type', req.headers['content-type']?.replace(/boundary=.*/, 'boundary') ?? 'none')
    res.setHeader('x-method', req.method)
    if (req.method === 'POST') req.pipe(res)
    else res.end('h€llo')
  }).listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  url = `http://127.0.0.1:${server.address().port}`
})
afterAll(() => { server.close(); server.closeAllConnections() })

const BODIES = `
  const part = new TextEncoder().encode('XXhelloXX').subarray(2, 7)
  const form = () => { const f = new FormData(); f.append('a', 'b\\nc'); f.append('q"', 'ü'); f.append('file', new Blob(['zip'], { type: 'x/y' }), 'n "1".txt'); return f }
  const stream = () => new ReadableStream({ start(c) { c.enqueue(part); c.enqueue(part.subarray(1, 3)); c.close() } })
  const bodies = { text: () => 'h€', bytes: () => part, buffer: () => part.slice().buffer, view: () => new DataView(part.buffer, 2, 5), query: () => new URLSearchParams({ a: 'b c' }), blob: () => new Blob(['zip'], { type: 'x/y' }), form, stream, number: () => 12, empty: () => '', none: () => null };`

describe('fetch', () => {
  it('gives a Response with everything Node has', async () => {
    const [, , cookies] = await sameAsNode(`
      const r = await fetch('${url}/x?y')
      const facts = [r instanceof Response, [r.ok, r.status, r.statusText, r.url, r.type, r.redirected, r.bodyUsed], r.headers.getSetCookie(), r.headers.get('set-cookie')]
      const copy = r.clone(), text = await r.text()
      const moved = await fetch('${url}/moved'), empty = await fetch('${url}/empty')
      return [...facts, text, r.bodyUsed, copy.bodyUsed, (await copy.arrayBuffer()).byteLength, await settle(() => r.text()), attempt(() => r.clone()),
        [moved.url, moved.redirected], [empty.status, empty.body, await empty.text(), empty.bodyUsed]]`)
    expect(cookies).toHaveLength(2)
  })

  it('sends every kind of body, with its content type', async () => {
    await sameAsNode(`${BODIES}
      const out = {}
      for (const [name, make] of Object.entries(bodies)) for (const wrap of [false, true]) {
        const init = { method: 'POST', body: make(), duplex: 'half' }
        const r = await fetch(...wrap ? [new Request('${url}/echo', init)] : ['${url}/echo', init])
        out[name + wrap] = [r.headers.get('x-type'), (await r.text()).replace(/^--.*?(--)?\\r$/gm, 'boundary$1')]
      }
      return out`)
  })

  it('reads the body as a stream, and tells when it was read', async () => {
    await sameAsNode(`
      const r = await fetch('${url}/x'), body = r.body, before = r.bodyUsed, reader = body.getReader(); let text = ''
      const locked = await settle(() => r.text())
      for (let p; !(p = await reader.read()).done;) text += new TextDecoder().decode(p.value, { stream: true })
      return [r.body === body, before, locked, text, r.bodyUsed]`)
  })

  it('stops for the signal of a Request, before anything is sent', async () => {
    const before = requests
    expect(await inSandbox(`try { await fetch(new Request('${url}', { signal: AbortSignal.abort() })) } catch (e) { return e.name + (e instanceof DOMException) }`)).toBe('AbortErrortrue')
    expect(requests).toBe(before)
  })

  it('takes over a Request, except what is given anew', async () => {
    await sameAsNode(`
      const first = new Request('${url}/echo', { method: 'post', body: 'one', headers: { 'x-a': '1' } })
      const second = new Request(first, { headers: { 'x-b': '2' } })
      const answer = await (await fetch(second, { body: 'two' })).text()
      return [first.bodyUsed, first.method, [...second.headers], answer, second.bodyUsed, await second.text()]`)
  })

  it('fails when the server hangs up in the middle, and only where the body is read', async () => {
    await expect(inSandbox(`const r = await fetch('${url}/broken'); if (r.status !== 200) return 'no'; await new Promise(d => setTimeout(d, 80)); return r.text()`)).rejects.toThrow()
    expect(await inSandbox(`const r = await fetch('${url}/broken'); await new Promise(d => setTimeout(d, 80)); return String(r.status)`)).toBe('200')
  })

  it('still sends a list of form parts', async () => {
    expect(await inSandbox(`return (await (await fetch('${url}/echo', { method: 'POST', body: [{ name: 'a', value: 'b' }, { name: 'f', value: new Uint8Array([72, 105]), filename: 'f.txt', contentType: 'x/y' }] })).text())`))
      .toMatch(/name="a"\r\n\r\nb\r\n[^]*name="f"; filename="f.txt"\r\nContent-Type: x\/y\r\n\r\nHi\r\n/)
  })

  it('matches permissions with the address as it was written', async () => {
    const permissions = [`http.fetch:GET::${url}`]
    expect(await inSandbox(`return String((await fetch('${url}')).status + (await fetch(new Request('${url}'))).status)`, { permissions })).toBe('400')
    await expect(inSandbox(`return fetch('${url}/other')`, { permissions })).rejects.toThrow('not permitted')
  })
})

describe('Request and Response', () => {
  it('read every kind of body in every way', async () => {
    await sameAsNode(`${BODIES}
      const out = {}
      for (const [name, make] of Object.entries(bodies)) for (const kind of ['text', 'bytes', 'arrayBuffer', 'blob']) for (const wrap of [b => new Response(b), b => new Request('http://a/', { method: 'POST', body: b, duplex: 'half' })]) {
        const r = wrap(make()), v = await r[kind](), text = kind === 'text' ? v : kind === 'blob' ? await v.text() : new TextDecoder().decode(v)
        ;(out[name] ??= []).push([text.replace(/^--.*?(--)?\\r$/gm, 'boundary$1'), (r.headers.get('content-type') ?? 'none').replace(/boundary=.*/, ''), r.bodyUsed, await settle(() => r.text().then(() => 'again')), kind === 'blob' ? v.type.replace(/boundary=.*/, '') : 0])
      }
      return out`)
  })

  it('read forms back, with their files', async () => {
    await sameAsNode(`${BODIES}
      const back = await new Response(form()).formData(), file = back.get('file')
      const query = await new Response(new URLSearchParams('a=1&a=2')).formData()
      return [[...back.keys()], back.get('a'), back.get('q"'), file.name, file.type, await file.text(), query.getAll('a'), await settle(() => new Response('x').formData())]`)
  })

  it('refuse and accept the same as Node', async () => {
    await sameAsNode(`
      const made = f => attempt(() => { const r = f(); return [r.status, r.statusText, r.ok, r.type, r.url, [...r.headers], r.body === null] })
      const asked = f => attempt(() => { const r = f(); return [r.method, r.url, [...r.headers], r.signal instanceof AbortSignal, r.body === null] })
      return [
        made(() => new Response()), made(() => new Response(null, { status: 204 })), made(() => new Response('x', { status: 204 })), made(() => new Response('x', { status: 99 })), made(() => new Response('', { status: 404, statusText: 'Nope' })), made(() => new Response(null, { statusText: 'a\\nb' })),
        made(() => Response.json({ a: 1 }, { status: 201 })), made(() => Response.json(undefined)), made(() => Response.error()), made(() => Response.redirect('http://a/b')), made(() => Response.redirect('http://a/b', 200)),
        asked(() => new Request('http://a')), asked(() => new Request('/relative')), asked(() => new Request('http://a', { body: 'x' })), asked(() => new Request('http://a', { method: 'patch' })), asked(() => new Request('http://a', { method: 'put' })), asked(() => new Request('http://a', { method: 'a b' })), asked(() => new Request('http://a', { method: 'TRACE' })), asked(() => new Request(new URL('http://a/ü'))), asked(() => new Request('http://a', { signal: {} }))]`)
  })

  it('clone a stream, so that both can be read', async () => {
    await sameAsNode(`${BODIES}
      const r = new Response(stream()), c = r.clone(), q = new Request('http://a', { method: 'POST', body: 'q' }), d = q.clone()
      return [await c.text(), await r.text(), await d.text(), await q.text()]`)
  })
})

describe('Headers and FormData', () => {
  it('Headers behave like Node', async () => {
    await sameAsNode(`
      const h = new Headers([['B', ' 2 '], ['a', '1'], ['Set-Cookie', 'x=1'], ['b', '3'], ['set-cookie', 'y=2']]); const first = [...h]
      h.set('a', 'new'); h.delete('B'); const seen = []; h.forEach((v, k, all) => seen.push(k, v, all === h)); h.set('set-cookie', 'only')
      const bad = [{ 'a b': '1' }, { a: 'x\\ny' }, { a: 'é' }, { a: '€' }, { '': '1' }, [['a']], [['a', 'b', 'c']], 'text', { a: 1, b: undefined }].map(i => attempt(() => [...new Headers(i)]))
      return [first, seen, h.has('A'), h.get('nope'), h.getSetCookie(), [...new Headers(h).keys()], bad, attempt(() => h.get('a b'))]`)
  })

  it('FormData behaves like Node', async () => {
    await sameAsNode(`
      const f = new FormData(); f.append('a', 1); f.append('b', 'x'); f.append('a', 2); f.append('c', new Blob(['z']))
      f.set('a', 3); f.set('n', null); const seen = []; f.forEach((v, k) => seen.push(k, typeof v))
      f.delete('b'); return [seen, f.getAll('a'), f.get('nope'), f.has('n'), [...f].length, [...f.keys()], attempt(() => f.append('s', 'text', 'name.txt'))]`)
  })
})

describe('http.server', () => {
  const serve = (handler, client) => `const s = http.server(0); s.on('request', async req => { ${handler} }); await s.open()
    try { const at = 'http://127.0.0.1:' + s.port; ${client} } finally { await s.close() }`
  const HTTP = { imports: 'import { http } from "@utils"' }

  it('gives the handler a Request, and sends any Response', async () => {
    const out = JSON.parse(await inSandbox(serve(
      `const copy = req.clone(); const h = new Headers({ 'x-is': [req instanceof Request, req.method, req.pathname, req.searchParams.get('q'), req.bodyUsed].join() }); h.append('set-cookie', 'a=1'); h.append('set-cookie', 'b=2')
       return req.pathname === '/json' ? Response.json(await req.json()) : new Response(req.pathname === '/buffer' ? (await req.arrayBuffer()) : (await copy.text()), { headers: h })`,
      `const a = await fetch(at + '/p?q=1', { method: 'PUT', body: 'text' }), b = await fetch(at + '/buffer', { method: 'POST', body: new Uint8Array([72, 105]) }), c = await fetch(at + '/json', { method: 'POST', body: '{"a":1}' }), d = await fetch(at + '/get')
       return JSON.stringify([a.headers.get('x-is'), a.headers.getSetCookie(), await a.text(), await b.text(), await c.json(), c.headers.get('content-type'), await d.text(), d.headers.get('x-is')])`), HTTP))
    expect(out).toEqual(['true,PUT,/p,1,false', ['a=1', 'b=2'], 'text', 'Hi', { a: 1 }, 'application/json', '', 'true,GET,/get,,false'])
  })

  it('passes on what fetch got', async () => {
    expect(await inSandbox(serve(`return fetch('${url}/x')`, `return (await fetch(at)).text()`), HTTP)).toBe('h€llo')
  })
})

it('shell.spawn gets exactly the bytes that are written', async () => {
  const node = JSON.stringify(process.execPath)
  expect(await inSandbox(`
    const s = shell.spawn(${JSON.stringify(`${node} -e "process.stdin.pipe(process.stdout)"`)}); let got = ''
    const ended = new Promise(d => s.stdout.on('end', d)); s.stdout.on('data', c => { got += c }); s.open?.()
    s.stdin.write(new TextEncoder().encode('XXhelloXX').subarray(2, 7)); s.stdin.end(); await ended; return got`, { imports: 'import { shell } from "@utils"' })).toBe('hello')
})

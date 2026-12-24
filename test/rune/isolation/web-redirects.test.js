import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { createServer } from 'node:http'
import { sandboxTools } from './same-as-node.js'

const { inSandbox, sameAsNode } = sandboxTools(['http.fetch:*::**'])

const listen = async handler => {
  const server = createServer(handler).listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  return server
}

let first
let second
let url
let other
const asked = []
beforeAll(async () => {
  second = await listen((req, res) => {
    asked.push('other ' + req.url)
    const { authorization, cookie, 'x-a': own } = req.headers
    res.end(JSON.stringify({ authorization, cookie, own }))
  })
  // Another name for the same computer, so another host for the web.
  other = `http://localhost:${second.address().port}`
  // "/302/x" redirects to "/x" with status 302, and "/302/other" to the other host.
  first = await listen((req, res) => {
    asked.push(req.url)
    let body = ''
    req.on('data', chunk => { body += chunk }).on('end', () => {
      const [, status, rest] = /^\/(\d{3})\/(.*)/.exec(req.url) ?? []
      if (req.url === '/bare') return res.writeHead(302).end('no location')
      if (req.url === '/ftp') return res.writeHead(302, { location: 'ftp://a/b' }).end()
      if (status) return res.writeHead(Number(status), { location: rest === 'other' ? `${other}/` : `/${rest}` }).end('moved')
      const { authorization, cookie, 'content-type': type, 'content-length': length, 'content-language': language } = req.headers
      res.end(JSON.stringify({ method: req.method, body, authorization, cookie, type, length, language }))
    })
  })
  url = `http://127.0.0.1:${first.address().port}`
})
beforeEach(() => { asked.length = 0 })
afterAll(() => { for (const server of [first, second]) { server.close(); server.closeAllConnections() } })

describe('a redirect', () => {
  const TRY = `const ask = async (path, init) => String(await settle(async () => { const r = await fetch('${'URL'}' + path, init); return [r.status, r.redirected, r.url, r.headers.get('location'), await r.text()].join(' ') })).replace(/^throws .*/, 'fails'); // which error is a known gap
    const stream = () => new ReadableStream({ start(c) { c.enqueue(new Uint8Array([65])); c.close() } });`
  const attempts = () => TRY.replace('URL', url)

  it('changes the method and the body as in Node', async () => {
    await sameAsNode(`${attempts()} const out = []
      for (const status of [301, 302, 303, 307, 308]) for (const method of ['POST', 'PUT', 'DELETE', 'HEAD', 'GET']) {
        const body = method === 'POST' || method === 'PUT' ? { body: 'data', headers: { 'content-language': 'uk', authorization: 'a' } } : {}
        out.push([status, method, await ask('/' + status + '/x', { method, ...body })])
      }
      for (const status of [302, 303, 307]) out.push(await ask('/' + status + '/x', { method: 'POST', body: stream(), duplex: 'half' }))
      return out`)
  })

  it('leaves logins and cookies behind on the way to another host', async () => {
    const out = await sameAsNode(`${attempts()} const headers = { authorization: 'secret', cookie: 'c=1', 'x-a': 'own' }
      return [await ask('/302/x', { headers }), await ask('/302/other', { headers }), await ask('/302/302/other', { headers })]`)
    expect(out[0]).toContain('"authorization":"secret"')
    expect(out[1]).toMatch(/ {"own":"own"}$/)
  })

  it('is followed only when that is asked for, and not for ever', async () => {
    await sameAsNode(`${attempts()} const chain = n => '/302'.repeat(n) + '/x'
      return [await ask('/302/x', { redirect: 'manual' }), await ask('/302/x', { redirect: 'error' }), await ask('/x', { redirect: 'error' }), await ask('/302/x', { redirect: 'follow' }), await ask(new URL('/302/x', '${url}').pathname),
        await ask('/bare'), await ask('/ftp'), await ask(chain(20)), await ask(chain(21)), await ask('/302/x#part'),
        new Request('${url}').redirect, new Request('${url}', { redirect: 'manual' }).clone().redirect, new Request(new Request('${url}', { redirect: 'error' })).redirect, attempt(() => new Request('${url}', { redirect: 'maybe' })),
        await settle(async () => (await fetch(new Request('${url}/302/x', { redirect: 'manual' }))).status)]`)
  })
})

describe('the permissions of a rune', () => {
  const get = path => `return (await fetch('${url}${path}')).text()`

  it('are checked for every address on the way, before it is asked for', async () => {
    await expect(inSandbox(get('/302/secret'), { permissions: [`http.fetch:GET::${url}/302/**`] })).rejects.toThrow(`'http.fetch:GET::${url}/secret' is not permitted`)
    expect(asked).toEqual(['/302/secret'])
    asked.length = 0
    await expect(inSandbox(get('/302/other'), { permissions: [`http.fetch:GET::${url}/**`] })).rejects.toThrow(`'http.fetch:GET::${other}/' is not permitted`)
    expect(asked).toEqual(['/302/other'])
  })

  it('let it go where they allow, with the method it then has', async () => {
    expect(await inSandbox(get('/302/other'), { permissions: [`http.fetch:GET::${url}/302/**`, `http.fetch:GET::${other}/**`] })).toBe('{}')
    const post = path => `return (await fetch('${url}${path}', { method: 'POST', body: 'x' })).text()`
    expect(await inSandbox(post('/303/x'), { permissions: [`http.fetch:POST::${url}/303/**`, `http.fetch:GET::${url}/x`] })).toContain('"method":"GET"')
    await expect(inSandbox(post('/307/x'), { permissions: [`http.fetch:POST::${url}/307/**`, `http.fetch:GET::${url}/x`] })).rejects.toThrow(`'http.fetch:POST::${url}/x' is not permitted`)
  })

  it('are not needed for an address that is only looked at', async () => {
    expect(await inSandbox(`const r = await fetch('${url}/302/secret', { redirect: 'manual' }); return r.status + r.headers.get('location')`, { permissions: [`http.fetch:GET::${url}/302/**`] })).toBe('302/secret')
    expect(asked).toEqual(['/302/secret'])
  })
})

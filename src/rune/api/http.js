import { createServer } from 'node:http'
import { openDownload } from './download.js'
import { noteRequest } from '../../shared/exit.js'

export class FetchError extends TypeError {
  constructor(message, { cause } = {}) {
    super(message)
    this.name = 'FetchError'
    if (cause !== undefined) this.cause = cause
  }
}

export function compilePath(path) {
  if (!path) return { regex: null, paramNames: [], score: -1 }
  const segments = path.split('/').filter(Boolean)
  let score = 0
  const parts = segments.map(seg => {
    if (seg.startsWith(':')) {
      score += 1
      return `(?<${seg.slice(1)}>[^/]+)`
    }
    score += 10
    return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  })
  return {
    regex: new RegExp(`^/${parts.join('/')}$`),
    paramNames: segments.filter(s => s.startsWith(':')).map(s => s.slice(1)),
    score,
  }
}

class HttpServerSession {
  constructor(port, host) {
    this.port = port
    this.host = host
    this._handler = null
    this._server = null
    this._state = 'CREATED'
    this._closedResolve = null
    this._closedPromise = new Promise(r => { this._closedResolve = r })
    this._reqIdCounter = 0
    this._requestAborts = new Map()
    this._wsRoutes = []
    this._pendingWsRoutes = []
    this._upgradeListenerAttached = false
  }

  getRequestAbort(reqId) {
    return this._requestAborts.get(reqId)
  }

  setHandler(handlerRef) {
    this._handler = handlerRef
  }

  _registerWsSession(wsSession, regex, score) {
    this._wsRoutes.push({ session: wsSession, regex, score })
    this._wsRoutes.sort((a, b) => b.score - a.score)
    if (this._server) {
      if (!this._upgradeListenerAttached) {
        this._server.on('upgrade', (req, socket, head) => this._handleUpgrade(req, socket, head))
        this._upgradeListenerAttached = true
      }
    } else {
      this._pendingWsRoutes.push({ wsSession, regex, score })
    }
  }

  _handleUpgrade(req, socket, head) {
    const pathname = req.url.split('?')[0]
    for (const route of this._wsRoutes) {
      const m = route.regex ? pathname.match(route.regex) : true
      if (m) {
        const params = route.regex ? (m.groups ?? {}) : {}
        route.session.handleUpgrade(req, socket, head, params)
        return
      }
    }
    socket.write('HTTP/1.1 404 Not Found\r\n\r\n')
    socket.destroy()
  }

  async open() {
    if (this._state !== 'CREATED') throw new Error(`HTTP server already open`)
    return new Promise((resolve, reject) => {
      this._server = createServer(async (req, res) => {
        try {
          const url = new URL(req.url, `http://${req.headers.host ?? this.host}`)
          const headers = {}
          for (let i = 0; i < req.rawHeaders.length; i += 2) {
            headers[req.rawHeaders[i].toLowerCase()] = req.rawHeaders[i + 1]
          }
          const bodyChunks = []
          for await (const chunk of req) bodyChunks.push(chunk)
          const bodyBuffer = Buffer.concat(bodyChunks)

          const reqId = this._reqIdCounter++
          const abort = new AbortController()
          this._requestAborts.set(reqId, abort)
          res.on('close', () => {
            abort.abort()
            this._requestAborts.delete(reqId)
          })

          const meta = {
            method: req.method,
            url: url.href,
            pathname: url.pathname,
            searchParams: Object.fromEntries(url.searchParams),
            headers,
            body: bodyBuffer.length > 0
              ? bodyBuffer.buffer.slice(bodyBuffer.byteOffset, bodyBuffer.byteOffset + bodyBuffer.byteLength)
              : null,
            reqId,
          }

          const result = await this._handler.apply(undefined, [meta], {
            arguments: { copy: true },
            result: { promise: true, copy: true },
          })

          res.writeHead(result.status ?? 200, result.statusText ?? '', result.headers ?? {})

          if (result.body != null) {
            res.end(Buffer.from(result.body))
          } else {
            res.end()
          }
        } catch (err) {
          if (!res.headersSent) res.writeHead(500)
          res.end(err.message)
        }
      })

      this._server.on('error', reject)
      this._server.listen(this.port, this.host, () => {
        this.port = this._server.address().port
        this._state = 'OPEN'
        this._server.removeListener('error', reject)
        if (this._pendingWsRoutes.length > 0) {
          this._pendingWsRoutes = []
          this._server.on('upgrade', (req, socket, head) => this._handleUpgrade(req, socket, head))
          this._upgradeListenerAttached = true
        }
        resolve()
      })

      this._server.on('close', () => {
        this._state = 'CLOSED'
        this._closedResolve()
      })
    })
  }

  close() {
    if (this._state === 'CLOSED') return this._closedPromise
    if (this._state === 'CREATED') {
      this._state = 'CLOSED'
      this._closedResolve()
      return this._closedPromise
    }
    return new Promise((resolve, reject) => {
      this._server.close((err) => err ? reject(err) : resolve())
    }).then(() => this._closedPromise)
  }

  closed() {
    return this._closedPromise
  }
}

/** How long a server may take to start answering, unless the caller passes a signal of its own. */
const ANSWER_LIMIT_MS = 30_000

/** Aborts `signal` when `ms` pass without `clear()`; `restart()` begins the wait again. */
function startAnswerLimit(ms) {
  const controller = new AbortController()
  let timer
  const restart = () => {
    clearTimeout(timer)
    timer = setTimeout(() => controller.abort(), ms)
  }
  restart()
  return { signal: controller.signal, restart, clear: () => clearTimeout(timer) }
}

const REDIRECTS = new Set([301, 302, 303, 307, 308])
const MAX_REDIRECTS = 20

/** The request a redirect leads to, as the Fetch standard changes it on the way. */
function redirected({ address, method, headers, body }, res, location) {
  const from = new URL(address)
  const to = new URL(location, from)
  if (!/^https?:$/.test(to.protocol)) throw new TypeError(`${from.href} redirects to ${to.href}, which is no web address`)
  if (!to.hash) to.hash = from.hash
  if (res.status !== 303 && typeof body?.pipe === 'function') throw new TypeError(`${from.href} redirects to ${to.href}, but a stream cannot be sent twice`)
  headers = new Headers(headers)
  if ((res.status === 303 && !['GET', 'HEAD'].includes(method)) || (res.status < 303 && method === 'POST')) {
    method = 'GET'
    body = undefined
    for (const name of ['content-encoding', 'content-language', 'content-location', 'content-type', 'content-length']) headers.delete(name)
  }
  if (to.origin !== from.origin) for (const name of ['authorization', 'proxy-authorization', 'cookie', 'host']) headers.delete(name)
  return { address: to.href, method, headers, body }
}

export function createHttpUtils(checkPermission, { answerLimitMs = ANSWER_LIMIT_MS } = {}) {
  // One controller for each request the server has not answered yet.
  const unanswered = new Set()

  async function fetch(url, { method = 'GET', headers = {}, body, signal, redirect = 'follow', ...rest } = {}) {
    if (checkPermission) checkPermission('http.fetch', `${method}::${url}`)

    let finalBody = body
    if (Array.isArray(body)) {
      const fd = new globalThis.FormData()
      for (const entry of body) {
        const { name, value, filename, contentType } = entry
        let val
        if (value instanceof globalThis.Blob) {
          val = value
        } else if (value instanceof Uint8Array || Buffer.isBuffer(value)) {
          const typeOpt = contentType ? { type: contentType } : {}
          val = new globalThis.Blob([value], typeOpt)
        } else {
          val = typeof value === 'string' ? value : String(value)
        }
        if (filename) {
          fd.append(name, val, filename)
        } else {
          fd.append(name, val)
        }
      }
      finalBody = fd
    }

    const limit = signal ? null : startAnswerLimit(answerLimitMs)
    const ending = new AbortController()
    unanswered.add(ending)
    // While a streamed body is still being sent, the server has nothing to answer yet.
    if (limit && typeof finalBody?.on === 'function') finalBody.on('progress', limit.restart)
    noteRequest()
    let request = { address: url, method, headers, body: finalBody }
    try {
      // Followed here and not by Node, so that each address on the way can be checked.
      for (let steps = 0; ; steps++) {
        const { address, ...init } = request
        const res = await globalThis.fetch(address, { ...init, signal: AbortSignal.any([signal ?? limit.signal, ending.signal]), ...rest, redirect: 'manual' })
        const location = REDIRECTS.has(res.status) && res.headers.get('location')
        if (!location || redirect === 'manual') return steps ? Object.defineProperty(res, 'redirected', { value: true }) : res
        res.body?.cancel().catch(() => {})
        if (redirect === 'error') throw new TypeError(`${address} redirects to ${location}, which the request does not allow`)
        if (steps === MAX_REDIRECTS) throw new TypeError(`More than ${MAX_REDIRECTS} redirects, the last one to ${location}`)
        request = redirected(request, res, location)
        if (checkPermission) checkPermission('http.fetch', `${request.method}::${request.address}`)
        limit?.restart()
      }
    } catch (err) {
      if (err.name === 'PermissionError') throw err
      if (limit?.signal.aborted) {
        throw new FetchError(
          `No answer from ${new URL(url).host} after ${answerLimitMs / 1000}s. To wait longer, set your own limit: fetch(url, { signal: AbortSignal.timeout(120_000) })`,
          { cause: err }
        )
      }
      // Node says why only in the cause, which a rune does not get.
      throw Object.assign(new FetchError(err.message, { cause: err }), err.cause?.code && { code: err.cause.code })
    } finally {
      unanswered.delete(ending)
      limit?.clear()
    }
  }

  const serverSessions = new Map()
  let nextServerId = 0
  const downloads = new Map()
  let nextDownloadId = 1

  return {
    fetch,
    server(port, opts = {}) {
      const host = opts.host ?? '127.0.0.1'
      if (checkPermission) checkPermission('http.server', `${host}:${port}`)
      const id = nextServerId++
      serverSessions.set(id, new HttpServerSession(port, host))
      return id
    },
    _getServerSession(id) {
      const s = serverSessions.get(id)
      if (!s) throw new Error(`Invalid http server session: ${id}`)
      return s
    },
    /** Starts to read a response's body and returns the number to ask for it with. */
    _openDownload(body, onEnd) {
      const id = nextDownloadId++
      downloads.set(id, openDownload(body, onEnd))
      return id
    },
    async _nextOfDownload(id) {
      try {
        const piece = await downloads.get(id).next()
        if (piece === null) downloads.delete(id)
        return piece
      } catch (err) {
        downloads.delete(id)
        throw err
      }
    },
    _cancelDownload(id) {
      downloads.get(id)?.cancel()
      downloads.delete(id)
    },
    /** Ends what the rune still waited for: an open request would keep crunes running. */
    disposeRequests() {
      for (const request of unanswered) request.abort()
      for (const id of [...downloads.keys()]) this._cancelDownload(id)
    },
    disposeServers() {
      for (const s of serverSessions.values()) s.close().catch(() => {})
      serverSessions.clear()
    },
  }
}

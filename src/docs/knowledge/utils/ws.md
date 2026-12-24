## Example

Connect to a server, and serve two paths yourself.

```javascript
import { http, ws, time, section } from '@utils'

export async function run() {
  // --- Client usage ---
  const socket = ws.client('ws://localhost:8080')
  const messages = []
  socket.on('message', (msg) => { messages.push(msg) })
  await socket.open()
  await socket.sendText(JSON.stringify({ type: 'PING' }))
  await time.after(500)
  await socket.close()

  // --- Server usage (piggyback on http.server) ---
  const srv = http.server(0)                              // OS-assigned port, loopback only
  srv.on('request', (req) => new Response('ok'))

  const jobs = ws.server(srv, { path: '/jobs' })          // path routing
  const logs = ws.server(srv, { path: '/logs/:jobId' })   // named path param

  jobs.on('connection', (conn) => {
    conn.on('message', (msg) => conn.sendText(`echo: ${msg}`))
  })

  logs.on('connection', (conn) => {
    const jobId = conn.pathParams.get('jobId')            // named param extraction
    conn.sendText(`streaming logs for job ${jobId}`)
    conn.on('close', () => {})
  })

  await srv.open()
  await jobs.open()
  await logs.open()
  await time.after(5_000)
  await logs.close()
  await jobs.close()
  await srv.close()

  return [section.create('ws-result', { type: 'markdown', content: messages.join('\n') })]
}
```

## Example

Ask a web address for data, and answer requests yourself.

```javascript
import { http, section } from '@utils'

export async function run() {
  // --- Client: fetch ---
  const res = await http.fetch('https://api.github.com/repos/darkrymit/crunes')
  const repo = await res.json()

  // --- Server: loopback HTTP + WebSocket piggyback ---
  const srv = http.server(0)   // loopback, OS-assigned port — no permission needed
  srv.on('request', (req) => {
    if (req.method === 'GET' && req.pathname === '/health')
      return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json' } })
    return new Response('Not Found', { status: 404 })
  })
  await srv.open()
  // use srv.port here ...
  await srv.close()

  return [
    section.create('result', {
      type: 'markdown',
      content: `**Repo**: ${repo.description}\n**Server port was**: ${srv.port}`
    })
  ]
}
```

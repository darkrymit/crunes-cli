import { listCacheBuckets } from '../index.js'

function pad(s, n) { return String(s ?? '-').padEnd(n) }

export async function handler({ projectDir, plugin, format = 'text' }) {
  const buckets = await listCacheBuckets(projectDir, { plugin })

  if (format === 'json') {
    process.stdout.write(JSON.stringify(buckets, null, 2) + '\n')
    return
  }

  if (buckets.length === 0) {
    console.log('No cache buckets.')
    return
  }

  function pluginLabel(entry) {
    return entry.pluginId ?? '-'
  }

  const cols = ['KEY', 'NAME', 'SCOPE', 'PLUGIN']
  const rows = buckets.map(b => [
    b.key,
    b.name,
    b.scope,
    pluginLabel(b),
  ])
  const widths = cols.map((c, i) => Math.max(c.length, ...rows.map(r => String(r[i] ?? '').length)))
  console.log(cols.map((c, i) => pad(c, widths[i])).join('  '))
  console.log(widths.map(w => '-'.repeat(w)).join('  '))
  for (const row of rows) {
    console.log(row.map((cell, i) => pad(cell, widths[i])).join('  '))
  }
}

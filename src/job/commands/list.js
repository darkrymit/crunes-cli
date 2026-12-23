import { listJobs, isRunning } from '../registry.js'

function pad(str, len) {
  return String(str ?? '-').padEnd(len)
}

export async function handler({ projectDir, format = 'text', all = false }) {
  const every = await listJobs(projectDir, { all })
  const jobs = []
  for (const job of every) if (await isRunning(job)) jobs.push(job)

  if (format === 'json') {
    process.stdout.write(JSON.stringify(jobs.map(r => ({
      id: r.id,
      runeKey: r.runeKey ?? null,
      spawnedBy: r.spawnedBy ?? null,
      status: 'alive',
      startedAt: r.startedAt,
      projectDir: r.projectDir,
    })), null, 2) + '\n')
    return
  }

  const finished = every.length - jobs.length
  const hint = finished ? `${finished} finished, remove ${finished === 1 ? 'it' : 'them'} with: crunes job clear${all ? ' --all' : ''}` : null

  if (jobs.length === 0) {
    console.log('No background jobs running.')
    if (hint) console.log(hint)
    return
  }

  const header = ['ID', 'RUNE', 'SPAWNED BY', 'STATUS', 'STARTED', ...(all ? ['FOLDER'] : [])]

  const rows = jobs.map(r => [
    r.id.slice(0, 8),
    r.runeKey ?? '-',
    r.spawnedBy ?? '-',
    'alive',
    new Date(r.startedAt).toLocaleString(),
    ...(all ? [r.projectDir] : []),
  ])

  const widths = header.map((h, i) =>
    Math.max(h.length, ...rows.map(r => String(r[i] ?? '').length))
  )

  console.log(header.map((h, i) => pad(h, widths[i])).join('  '))
  console.log(widths.map(w => '-'.repeat(w)).join('  '))
  for (const row of rows) {
    console.log(row.map((cell, i) => pad(cell, widths[i])).join('  '))
  }
  if (hint) console.log(`\n${hint}`)
}

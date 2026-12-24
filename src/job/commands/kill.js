import { listJobs, deleteJob, isRunning, resolveJobId } from '../registry.js'
import { killWindowsShellJob } from '../kill-tree.js'
import { fail } from '../../shared/output.js'

export async function handler({ id, projectDir }) {
  const jobs = await listJobs(projectDir)

  let resolvedId
  try {
    resolvedId = resolveJobId(id, jobs)
  } catch (err) {
    fail(err.message)
  }

  const record = jobs.find(j => j.id === resolvedId)
  const label = `job ${record.id.slice(0, 8)} (${record.runeKey ?? 'unknown'})`

  // Its process number may belong to another program by now.
  if (!await isRunning(record, { fresh: true })) {
    await deleteJob(projectDir, record.id)
    console.log(`The ${label} had already ended. Removed its record.`)
    return
  }

  if (process.platform === 'win32' && record.type === 'shell') {
    await killWindowsShellJob(projectDir, record)
  } else {
    try { process.kill(record.pid, 'SIGTERM') } catch { /* already gone */ }
  }
  await deleteJob(projectDir, record.id)
  console.log(`Sent SIGTERM to ${label}`)
}

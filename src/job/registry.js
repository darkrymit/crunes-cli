import { readFile, writeFile, mkdir, readdir, rm, stat } from 'node:fs/promises'
import { uptime } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { getLocalBase, getStorePath } from '../store/index.js'
import { loadProjects } from '../project/index.js'
import { processStarts } from './process-start.js'

export const KEEP_DAYS = 7
const CLEAN_UP_ONE_IN = 100

function jobsDir(projectDir)       { return join(getLocalBase(projectDir), 'jobs') }
function jobDir(projectDir, id)    { return join(jobsDir(projectDir), id) }

export function jobStdoutPath(projectDir, id) { return join(jobDir(projectDir, id), 'stdout.log') }
export function jobStderrPath(projectDir, id) { return join(jobDir(projectDir, id), 'stderr.log') }
export function jobStdinPath(projectDir, id)  { return join(jobDir(projectDir, id), 'stdin.log') }
export function jobPgidPath(projectDir, id)   { return join(jobDir(projectDir, id), 'pgid') }

export async function updateJobPid(projectDir, id, pid) {
  const record = await getJob(projectDir, id)
  if (!record) return
  record.pid = pid
  await writeFile(join(jobDir(projectDir, id), 'job.json'), JSON.stringify(record, null, 2), 'utf8')
}

export async function createJob(pid, { type = 'rune', spawnedBy, runeKey, projectDir, args = [] } = {}) {
  const id = randomUUID()
  const record = { id, type, pid, startedAt: new Date().toISOString(), projectDir, spawnedBy, runeKey, args }
  const dir = jobDir(projectDir, id)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'job.json'), JSON.stringify(record, null, 2), 'utf8')
  // Not waited for: a rune that starts a job should not pay for old ones.
  if (Math.random() < 1 / CLEAN_UP_ONE_IN) removeOldJobs(projectDir).catch(() => {})
  return { id }
}

async function readRecord(dir) {
  try {
    return JSON.parse(await readFile(join(dir, 'job.json'), 'utf8'))
  } catch {
    return null
  }
}

export function getJob(projectDir, id) {
  return readRecord(jobDir(projectDir, id))
}

/** Every job kept in these folders, as `{ dir, record }`. */
async function readJobs(bases) {
  const found = await Promise.all(bases.map(async base => {
    let entries
    try { entries = await readdir(base, { withFileTypes: true }) } catch { return [] }
    return Promise.all(entries.filter(e => e.isDirectory()).map(async e => {
      const dir = join(base, e.name)
      return { dir, record: await readRecord(dir) }
    }))
  }))
  // Windows may name one folder in two ways, with a small or a capital drive letter, so a job can turn up twice.
  return [...new Map(found.flat().filter(job => job.record).map(job => [job.record.id, job])).values()]
}

/** Job folders of directories without a project of their own. */
async function rootlessJobsDirs() {
  const base = join(getStorePath(), 'rootless')
  try { return (await readdir(base)).map(name => join(base, name, 'jobs')) } catch { return [] }
}

async function everyJobsDir(projectDir) {
  const { projects = {} } = await loadProjects()
  const known = Object.values(projects).map(p => join(p.path, '.crunes', 'jobs'))
  return [...new Set([jobsDir(projectDir), ...known, ...await rootlessJobsDirs()])]
}

export async function listJobs(projectDir, { all = false } = {}) {
  const jobs = await readJobs(all ? await everyJobsDir(projectDir) : [jobsDir(projectDir)])
  return jobs.map(job => job.record)
}

export async function deleteJob(projectDir, id) {
  await rm(jobDir(projectDir, id), { recursive: true, force: true })
}

async function removeFinished(bases, isWanted = () => true) {
  const finished = []
  for (const job of await readJobs(bases)) if (!await isRunning(job.record)) finished.push(job)
  const removed = await Promise.all(finished.map(async ({ dir, record }) => {
    if (!await isWanted(dir, record)) return false
    try { await rm(dir, { recursive: true, force: true }); return true } catch { return false /* a log is still open */ }
  }))
  return removed.filter(Boolean).length
}

/** Removes finished jobs with their logs, and returns how many. */
export async function clearJobs(projectDir, { all = false } = {}) {
  return removeFinished(all ? await everyJobsDir(projectDir) : [jobsDir(projectDir)])
}

/** Leaves other projects' folders alone: each looks after its own. */
export async function removeOldJobs(projectDir, now = Date.now()) {
  const oldest = now - KEEP_DAYS * 86_400_000
  return removeFinished([...new Set([jobsDir(projectDir), ...await rootlessJobsDirs()])], async (dir, record) => {
    if (Date.parse(record.startedAt) >= oldest) return false
    // A daemon that ran for weeks and stopped an hour ago is not old: its log says why it stopped.
    const written = await Promise.all(['stdout.log', 'stderr.log'].map(f => stat(join(dir, f)).then(s => s.mtimeMs, () => 0)))
    return Math.max(...written) < oldest
  })
}

export function resolveJobId(id, jobs) {
  const exact = jobs.find(j => j.id === id)
  if (exact) return exact.id
  const matches = jobs.filter(j => j.id.startsWith(id))
  if (matches.length === 1) return matches[0].id
  if (matches.length === 0) throw new Error(`No job matching "${id}".`)
  throw new Error(`Ambiguous id "${id}" — matches: ${matches.map(j => j.id).join(', ')}.`)
}

export function isAlive(pid) {
  try { process.kill(pid, 0); return true } catch { return false }
}

const MARGIN_MS = 60_000

/** The last answer to when processes started. Asking takes a moment, and a rune may ask for its job every second. */
let known = null

/**
 * Whether the process with this number is the one that started then. Numbers are handed out again,
 * so the one in a record may belong to another program by now, however alive it looks.
 */
async function isSameProcess(pid, then, fresh) {
  // The computer has started again since. Costs nothing, but Windows does not count a shutdown with Fast Startup.
  if (then < Date.now() - uptime() * 1000 - MARGIN_MS) return false
  const matches = () => {
    const start = known.starts.get(pid)
    return start != null && Math.abs(start - then) < MARGIN_MS
  }
  if (!fresh && known) {
    if (!known.starts || matches()) return true
    // An answer from later than the start is final: the process had ended by then.
    if (known.at > then + MARGIN_MS) return false
  }
  const at = Date.now()
  known = { at, starts: await processStarts() }
  return !known.starts || matches()
}

/** Whether a job's own process still runs. `fresh` asks the system again, for a caller about to end it. */
export async function isRunning({ pid, startedAt }, { fresh = false } = {}) {
  const then = Date.parse(startedAt)
  if (pid == null) return then > Date.now() - MARGIN_MS // being started: the number is written a moment later
  return isAlive(pid) && await isSameProcess(pid, then, fresh)
}

/** Whether another program has a job's number now. Not so for a job that merely ended: what it started may live on. */
export async function isNumberReused({ pid, startedAt }) {
  return pid != null && isAlive(pid) && !await isSameProcess(pid, Date.parse(startedAt), true)
}

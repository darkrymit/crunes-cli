import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir, uptime } from 'node:os'
import { join } from 'node:path'
import { createJob, getJob, clearJobs, removeOldJobs, isRunning, listJobs, deleteJob, resolveJobId, jobStdoutPath } from '../../../src/job/registry.js'
import { elapsedMs, wmicTime } from '../../../src/job/process-start.js'
import { sleeper } from '../../job/sleeper.js'

describe('job registry', () => {
  let tmp, projectDir

  beforeEach(async () => {
    tmp        = await mkdtemp(join(tmpdir(), 'crunes-jobs-'))
    projectDir = join(tmp, 'proj')
    process.env.CRUNES_STORE = join(tmp, 'store')
    // createJob cleans up old jobs by itself now and then, which would change what these tests count.
    vi.spyOn(Math, 'random').mockReturnValue(1)
  })
  afterEach(async () => {
    vi.restoreAllMocks()
    delete process.env.CRUNES_STORE
    await rm(tmp, { recursive: true, force: true })
  })

  it('createJob returns a full UUID id and writes a record with full provenance', async () => {
    const { id } = await createJob(12345, { spawnedBy: 'server', runeKey: 'worker', projectDir, args: ['--port', '3000'] })
    expect(id).toMatch(/^[0-9a-f-]{36}$/)
    const record = await getJob(projectDir, id)
    expect(record).toMatchObject({ id, pid: 12345, type: 'rune', projectDir, spawnedBy: 'server', runeKey: 'worker' })
    expect(typeof record.startedAt).toBe('string')
  })

  it('getJob returns null for unknown id', async () => {
    await createJob(process.pid, { spawnedBy: 'test', runeKey: 'r', projectDir, args: [] })
    expect(await getJob(projectDir, 'no-such-id')).toBeNull()
  })

  it('clearJobs removes records for dead PIDs', async () => {
    const { id } = await createJob(999999999, { spawnedBy: 'test', runeKey: 'r', projectDir, args: [] })
    await clearJobs(projectDir)
    expect(await getJob(projectDir, id)).toBeNull()
  })

  it('clearJobs keeps records for alive PIDs', async () => {
    const child = sleeper()
    try {
      const { id } = await createJob(child.pid, { spawnedBy: 'test', runeKey: 'r', projectDir, args: [] })
      await clearJobs(projectDir)
      expect(await getJob(projectDir, id)).not.toBeNull()
    } finally {
      child.kill()
    }
  })

  it('clearJobs is a no-op when jobs dir does not exist', async () => {
    const nonexistent = join(tmp, 'no-such-proj')
    await expect(clearJobs(nonexistent)).resolves.toBe(0)
  })

  it('listJobs returns all records for a project', async () => {
    const { id } = await createJob(process.pid, { spawnedBy: 'test', runeKey: 'r', projectDir, args: [] })
    const jobs = await listJobs(projectDir)
    expect(jobs).toHaveLength(1)
    expect(jobs[0].id).toBe(id)
  })

  it('listJobs returns empty array when no jobs exist', async () => {
    expect(await listJobs(projectDir)).toEqual([])
  })

  it('deleteJob removes the job directory', async () => {
    const { id } = await createJob(process.pid, { spawnedBy: 'test', runeKey: 'r', projectDir, args: [] })
    await deleteJob(projectDir, id)
    expect(await getJob(projectDir, id)).toBeNull()
  })

  it('deleteJob is a no-op for unknown id', async () => {
    await expect(deleteJob(projectDir, 'no-such-id')).resolves.toBeUndefined()
  })

  const DAY = 86_400_000
  /** A job started some days ago whose output was last written `quiet` days ago. */
  async function oldJob(pid, days, quiet = days, dir = projectDir) {
    const { id } = await createJob(pid, { spawnedBy: 'test', runeKey: 'r', projectDir: dir, args: [] })
    const log = jobStdoutPath(dir, id)
    const file = join(log, '..', 'job.json')
    await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), startedAt: new Date(Date.now() - days * DAY).toISOString() }))
    await writeFile(log, 'output')
    const at = new Date(Date.now() - quiet * DAY)
    await utimes(log, at, at)
    return id
  }

  it('removeOldJobs takes what finished more than 7 days ago, also of other folders without a project', async () => {
    const other = join(tmp, 'other')
    const old = await oldJob(999999999, 8)
    const oldElsewhere = await oldJob(999999999, 8, 8, other)
    const recent = await oldJob(999999999, 6)
    const daemon = await oldJob(999999999, 30, 0)
    expect(await removeOldJobs(projectDir)).toBe(2)
    expect(await getJob(projectDir, old)).toBeNull()
    expect(await getJob(other, oldElsewhere)).toBeNull()
    expect(await getJob(projectDir, recent)).not.toBeNull()
    expect(await getJob(projectDir, daemon)).not.toBeNull()
  })

  it('is a job\'s process only when it started with the job', async () => {
    const at = ms => new Date(Date.now() - ms).toISOString()
    const child = sleeper()
    try {
      for (const fresh of [false, true]) {
        expect(await isRunning({ pid: child.pid, startedAt: at(0) }, { fresh })).toBe(true)
        expect(await isRunning({ pid: child.pid, startedAt: at(90_000) }, { fresh })).toBe(false)
        expect(await isRunning({ pid: child.pid, startedAt: at(uptime() * 1000 + 3_600_000) }, { fresh })).toBe(false)
      }
    } finally {
      child.kill()
    }
  })

  it('finds a process that started after the system was last asked', async () => {
    const first = sleeper()
    let second
    try {
      const startedAt = new Date().toISOString()
      expect(await isRunning({ pid: first.pid, startedAt })).toBe(true)
      second = sleeper()
      expect(await isRunning({ pid: second.pid, startedAt: new Date().toISOString() })).toBe(true)
    } finally {
      first.kill()
      second?.kill()
    }
  })

  it('reads how long ps says a process has run', () => {
    expect(['00:07', '03:07', '02:03:07', '12-02:03:07'].map(elapsedMs)).toEqual([7000, 187_000, 7_387_000, 1_044_187_000])
  })

  it('reads the times wmic prints, whatever the time zone', () => {
    const at = Date.UTC(2026, 11, 23, 19, 24, 33, 91)
    expect(['20261223212433.091000+120', '20261223142433.091000-300', '20261223192433.091000+000'].map(wmicTime)).toEqual([at, at, at])
  })

  it('a job that is being started has no process number yet and is kept', async () => {
    const { id } = await createJob(null, { spawnedBy: 'test', runeKey: 'r', projectDir, args: [] })
    expect(await clearJobs(projectDir)).toBe(0)
    expect(await getJob(projectDir, id)).not.toBeNull()
    expect(await isRunning({ pid: null, startedAt: new Date(Date.now() - 120_000).toISOString() })).toBe(false)
  })
})

describe('resolveJobId', () => {
  let tmp, projectDir

  beforeEach(async () => {
    tmp        = await mkdtemp(join(tmpdir(), 'crunes-jobs-resolve-'))
    projectDir = tmp
  })
  afterEach(async () => {
    await rm(tmp, { recursive: true, force: true })
  })

  it('returns exact id when full UUID matches', async () => {
    const { id } = await createJob(process.pid, { spawnedBy: 's', runeKey: 'r', projectDir, args: [] })
    const jobs = await listJobs(projectDir)
    expect(resolveJobId(id, jobs)).toBe(id)
  })

  it('resolves by 8-char prefix when unambiguous', async () => {
    const { id } = await createJob(process.pid, { spawnedBy: 's', runeKey: 'r', projectDir, args: [] })
    const jobs = await listJobs(projectDir)
    expect(resolveJobId(id.slice(0, 8), jobs)).toBe(id)
  })

  it('throws on no match', () => {
    expect(() => resolveJobId('xxxxxxxx', [])).toThrow(/No job matching/)
  })

  it('throws on ambiguous prefix', () => {
    const fakeJobs = [
      { id: 'aabbcc11-0000-0000-0000-000000000000' },
      { id: 'aabbcc22-0000-0000-0000-000000000000' },
    ]
    expect(() => resolveJobId('aabbcc', fakeJobs)).toThrow(/Ambiguous id/)
  })
})

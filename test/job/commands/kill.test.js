import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { join } from 'node:path'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createJob, getJob, jobStdoutPath } from '../../../src/job/registry.js'
import { sleeper } from '../sleeper.js'
import { handler } from '../../../src/job/commands/kill.js'

const META = { spawnedBy: 'server', runeKey: 'worker', args: [] }

describe('jobs kill handler', () => {
  let tmp, projDir, child

  beforeEach(async () => {
    tmp     = await mkdtemp(join(tmpdir(), 'crunes-jobs-kill-'))
    projDir = await mkdtemp(join(tmpdir(), 'crunes-jobs-killproj-'))
    process.env.CRUNES_STORE = tmp
    child = sleeper()
  })
  afterEach(async () => {
    delete process.env.CRUNES_STORE
    vi.restoreAllMocks()
    child.kill()
    await rm(tmp,     { recursive: true, force: true })
    await rm(projDir, { recursive: true, force: true })
  })

  it('deletes the job record and prints confirmation', async () => {
    const { id } = await createJob(child.pid, { ...META, projectDir: projDir })
    const logs = []
    vi.spyOn(console, 'log').mockImplementation((...a) => logs.push(a.join(' ')))
    vi.spyOn(process, 'kill').mockImplementation(() => {})
    await handler({ id, projectDir: projDir })
    expect(await getJob(projDir, id)).toBeNull()
    expect(logs.join('\n')).toMatch(/Sent SIGTERM to job .* \(worker\)/)
  })

  it.each([['a minute and a half ago', 90_000], ['years ago', 200_000_000_000]])('signals nobody when another program has the number of a job from %s', async (_, ago) => {
    const { id } = await createJob(child.pid, { ...META, projectDir: projDir })
    const file = join(jobStdoutPath(projDir, id), '..', 'job.json')
    await writeFile(file, JSON.stringify({ ...JSON.parse(await readFile(file, 'utf8')), startedAt: new Date(Date.now() - ago).toISOString() }))
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => {})
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await handler({ id, projectDir: projDir })
    expect(kill.mock.calls.filter(([, signal]) => signal !== 0)).toEqual([])
    expect(log.mock.calls.join()).toMatch(/already ended/)
    expect(await getJob(projDir, id)).toBeNull()
  })

  it('kills by 8-char prefix', async () => {
    const { id } = await createJob(child.pid, { ...META, projectDir: projDir })
    vi.spyOn(process, 'kill').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await handler({ id: id.slice(0, 8), projectDir: projDir })
    expect(await getJob(projDir, id)).toBeNull()
  })

  it('exits 1 when job not found', async () => {
    vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('exit') })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(
      handler({ id: 'no-such-id', projectDir: projDir })
    ).rejects.toThrow('exit')
  })
})

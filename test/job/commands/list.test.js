import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { join } from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { createJob } from '../../../src/job/registry.js'
import { sleeper } from '../sleeper.js'
import { handler } from '../../../src/job/commands/list.js'

const META = { spawnedBy: 'server', runeKey: 'worker', args: [] }

describe('jobs list handler', () => {
  let tmp, projDir

  beforeEach(async () => {
    tmp     = await mkdtemp(join(tmpdir(), 'crunes-jobs-list-'))
    projDir = await mkdtemp(join(tmpdir(), 'crunes-jobs-proj-'))
    process.env.CRUNES_STORE = tmp
  })
  afterEach(async () => {
    delete process.env.CRUNES_STORE
    vi.restoreAllMocks()
    await rm(tmp,     { recursive: true, force: true })
    await rm(projDir, { recursive: true, force: true })
  })

  it('prints "No background jobs." when project has no jobs', async () => {
    const logs = []
    vi.spyOn(console, 'log').mockImplementation((...a) => logs.push(a.join(' ')))
    await handler({ projectDir: projDir })
    expect(logs.join('\n')).toMatch(/no background jobs/i)
  })

  it('prints job rows containing rune key and spawned-by', async () => {
    const child = sleeper()
    await createJob(child.pid, { ...META, projectDir: projDir })
    const logs = []
    vi.spyOn(console, 'log').mockImplementation((...a) => logs.push(a.join(' ')))
    try { await handler({ projectDir: projDir }) } finally { child.kill() }
    const out = logs.join('\n')
    expect(out).toMatch(/worker/)
    expect(out).toMatch(/server/)
  })
})

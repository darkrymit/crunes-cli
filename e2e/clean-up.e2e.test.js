import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { makeProject, runeEntry, runePath } from './helpers.js'

let project
afterEach(() => project?.cleanup())

const ok = (args, options) => {
  const result = project.run(args, options)
  expect(result.code, result.report).toBe(0)
  return result.stdout + result.stderr
}

describe('job clear', () => {
  /** A record as an ended job leaves it. */
  const finished = (base, id, projectDir) => {
    const dir = path.join(base, 'jobs', id)
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, 'job.json'), JSON.stringify({ id, type: 'rune', pid: 999999999, startedAt: new Date().toISOString(), projectDir, spawnedBy: 'x', runeKey: 'y', args: [] }))
    writeFileSync(path.join(dir, 'stdout.log'), 'output')
  }

  it('is needed to remove finished jobs: job list only shows', () => {
    project = makeProject({ '.crunes/config.json': {} })
    const base = path.join(project.dir, '.crunes')
    finished(base, 'aaaa', project.dir)
    finished(base, 'bbbb', project.dir)

    expect(ok(['job', 'list'])).toBe('No background jobs running.\n2 finished, remove them with: crunes job clear\n')
    expect(readdirSync(path.join(base, 'jobs'))).toHaveLength(2)
    expect(JSON.parse(ok(['job', 'list', '--format', 'json']))).toEqual([])
    expect(ok(['job', 'clear'])).toContain('Removed 2 finished jobs')
    expect(readdirSync(path.join(base, 'jobs'))).toHaveLength(0)
    expect(ok(['job', 'list'])).toBe('No background jobs running.\n')
  })

  it('--all reaches known projects and folders without one', () => {
    project = makeProject({ '.crunes/config.json': {}, 'second/.crunes/config.json': {} })
    const store = path.join(project.dir, '../store')
    const second = path.join(project.dir, 'second')
    const sameFolder = process.platform === 'win32' ? project.dir.toUpperCase() : project.dir
    project.writeStore({ 'projects.json': { format: '1', projects: { s: { path: second, alias: 'second' }, same: { path: sameFolder, alias: 'same' } } } })
    finished(path.join(project.dir, '.crunes'), 'aaaa', project.dir)
    finished(path.join(second, '.crunes'), 'bbbb', second)
    finished(path.join(store, 'rootless', '12345678'), 'cccc', '/somewhere')

    expect(ok(['job', 'list', '--all'])).toContain('3 finished, remove them with: crunes job clear --all')
    expect(ok(['job', 'clear'])).toContain('Removed 1 finished job')
    expect(ok(['job', 'clear', '--all'])).toContain('Removed 2 finished jobs')
    expect(existsSync(path.join(second, '.crunes/jobs/bbbb'))).toBe(false)
  })

  it('keeps a job that runs', () => {
    project = makeProject({
      '.crunes/config.json': { runes: { start: runeEntry('start', ['shell.run:sleep 60', 'shell.job.start:sleep 60']) } },
      [runePath('start')]: `import { shell } from '@utils'
export async function run() { return String((await shell.job.start('sleep 60')).id) }`,
    })
    const id = ok(['run', 'start']).trim()
    try {
      expect(ok(['job', 'clear'])).toContain('Removed 0 finished jobs')
      const [job] = JSON.parse(ok(['job', 'list', '--all', '--format', 'json']))
      expect(job).toMatchObject({ id, status: 'alive' })
      expect(path.resolve(job.projectDir)).toBe(path.resolve(project.dir))
    } finally {
      ok(['job', 'kill', id])
    }
    expect(JSON.parse(ok(['job', 'list', '--format', 'json']))).toEqual([])
  })
})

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

describe('cache clear', () => {
  const FILL = `import { cache } from '@utils'
export async function run() {
  for (const name of ['one', 'two']) {
    const box = await cache.open('@local-cache', name)
    await box.set('old', 1, -1)
    await box.set('kept', 1)
  }
  return 'filled'
}`
  const fill = () => {
    project = makeProject({ '.crunes/config.json': { runes: { fill: runeEntry('fill') } }, [runePath('fill')]: FILL })
    ok(['run', 'fill'])
  }
  const files = name => readdirSync(path.join(project.dir, '.crunes/caches/project', name)).filter(f => f.endsWith('.json'))
  const keys = () => JSON.parse(ok(['cache', 'list', '--format', 'json'])).map(b => b.key)

  it('without a name removes expired keys from every bucket', () => {
    fill()
    expect(ok(['cache', 'clear', '--plugin'])).toBe('No cache buckets.\n')
    expect(ok(['cache', 'clear'])).toBe('Removed 2 expired keys. Looked in 2 cache buckets.\n')
    expect(files('one')).toEqual(['kept.json'])
    expect(ok(['cache', 'clear'])).toBe('No expired keys in 2 cache buckets.\n')
  })

  it('finds the buckets of the project by the key cache list shows, as unset and delete do', () => {
    fill()
    const [one, two] = keys()
    expect(ok(['cache', 'clear', one])).toBe('Removed 1 expired key from "one".\n')
    ok(['cache', 'unset', one, 'kept'])
    expect(files('one')).toEqual([])
    expect(files('two')).toHaveLength(2)
    ok(['-y', 'cache', 'delete', two])
    expect(keys()).toEqual([one])
  })
})

describe('plugin list', () => {
  it('says which config enables a plugin', () => {
    project = makeProject({ '.crunes/config.json': { plugins: { 'm@a': true, 'm@b': true } } })
    const entry = { path: '/nowhere', version: '1.0.0' }
    project.writeStore({
      'config.json': { plugins: { 'm@a': true } },
      'packages.json': { format: '1', plugins: { 'm@a': entry, 'm@b': entry, 'm@c': entry } },
    })
    expect(ok(['plugin', 'list'])).toBe('m@a  v1.0.0 [enabled: global] (cannot be read)\nm@b  v1.0.0 [enabled: project] (cannot be read)\nm@c  v1.0.0 (cannot be read)\n')
  })
})

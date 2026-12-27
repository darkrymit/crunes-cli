import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { makeProject, runeEntry, runePath } from './helpers.js'

let project
afterEach(() => project?.cleanup())

const writer = `import { fs, section } from '@utils'
export async function run() {
  await fs.write('out/result.txt', 'written')
  return section.create('done', { type: 'text', content: 'done' })
}`

const projectWith = allow => makeProject({
  '.crunes/config.json': { runes: { writer: runeEntry('writer', allow) } },
  [runePath('writer')]: writer,
})

describe('a rune that writes a file', () => {
  it('is stopped without the permission, writes nothing, and says what to allow', () => {
    project = projectWith([])

    const result = project.run(['run', 'writer'])

    expect(result.code, result.report).toBe(77)
    expect(existsSync(path.join(project.dir, 'out')), result.report).toBe(false)
    expect(result.stderr).toContain("crunes permissions allow writer 'fs.write:out/result.txt'")
  })

  it('tells a program what was denied and the one command that allows it', () => {
    project = projectWith([])
    for (const format of ['json', 'jsonl']) {
      const result = project.run(['run', '--format', format, 'writer'])
      expect(result.code, result.report).toBe(77)
      expect(JSON.parse(result.stdout)).toEqual({
        type: 'error',
        code: 'PERMISSION_DENIED',
        message: `Rune "writer" failed: \n'fs.write:out/result.txt' is not permitted.`,
        hint: "crunes permissions allow writer 'fs.write:out/result.txt'",
      })
    }
  })

  it('tells a program in a REPL session too, at the start and for an input', () => {
    for (const [body, input] of [[`repl() { await fs.write('a.txt', '') }\nexport async function inputRepl() {}`, ''], [`inputRepl({ type }) { if (type === 'line') await fs.write('a.txt', '') }`, '{"type":"line","text":"x","id":"1"}\n']]) {
      project = makeProject({
        '.crunes/config.json': { runes: { shell: { ...runeEntry('shell'), repl: { command: runePath('shell') } } } },
        [runePath('shell')]: `import { fs } from '@utils'\nexport async function run() {}\nexport async function ${body}`,
      })
      const result = project.run(['repl', '--format', 'jsonl', 'shell'], { input })
      const events = result.stdout.trim().split('\n').map(line => JSON.parse(line))
      expect(events, result.report).toContainEqual(expect.objectContaining({
        type: 'error', code: 'PERMISSION_DENIED', hint: "crunes permissions allow shell 'fs.write:a.txt' --repl",
      }))
      // Without its start there is no session; a denied input is reported and the session goes on.
      expect(result.code, result.report).toBe(input ? 0 : 77)
      project.cleanup()
    }
  })

  // The printed command is only worth printing if it works as it stands, so these run it.
  it.each(['own', 'project:own', 'show', 'tools:show', 'mkt@tools:show', 'short'])('runs %s once the printed command is followed', key => {
    const reader = `import { fs } from '@utils'\nexport async function run() { return (await fs.read('shipped.txt')) + (await fs.read('other.txt')) }`
    project = makeProject({
      '.crunes/config.json': {
        plugins: { 'mkt@tools': true },
        runes: { own: runeEntry('own', ['fs.read:shipped.txt']), short: { plugin: 'mkt@tools:show' } },
      },
      [runePath('own')]: reader,
      'shipped.txt': 'shipped content, ',
      'other.txt': 'other content',
    })
    const pluginDir = path.join(project.dir, '../store/tools')
    project.writeStore({
      'tools/.crunes-package/manifest.json': {
        format: '1', kind: 'plugin', name: 'tools', runes: { show: { run: { command: 'show.rune.js', permissions: { allow: ['fs.read:shipped.txt'] } } } },
      },
      'tools/show.rune.js': reader,
      'packages.json': { format: '1', plugins: { 'mkt@tools': { version: '1.0.0', path: pluginDir, cacheDir: pluginDir, local: true, consentedPermissions: {} } } },
    })

    const denied = project.run(['run', '--format', 'json', key])
    const [, target, grant] = /^crunes permissions allow (\S+) '(.+)'$/.exec(JSON.parse(denied.stdout).hint)
    const allowed = project.run(['permissions', 'allow', target, grant])
    expect(allowed.code, allowed.report).toBe(0)

    const result = project.run(['run', key])
    expect(result.code, result.report).toBe(0)
    expect(result.stdout).toContain('shipped content, other content')
  })

  it('writes the file once the permission is granted', () => {
    project = projectWith(['fs.write:out/**'])

    const result = project.run(['run', 'writer'])

    expect(result.code, result.report).toBe(0)
    expect(readFileSync(path.join(project.dir, 'out/result.txt'), 'utf8')).toBe('written')
  })

  it('shows, removes, and locks permissions through crunes permissions', () => {
    project = projectWith(['fs.write:out/**'])

    const shown = project.run(['permissions', 'show', 'writer', '--format', 'json'])
    expect(shown.code, shown.report).toBe(0)
    expect(JSON.parse(shown.stdout)).toEqual({
      key: 'writer', lifecycle: 'run', native: false, allow: ['fs.write:./out/**'], deny: [],
    })

    const locked = project.run(['permissions', 'allow', 'writer', 'fs.read:**'], { env: { CRUNES_LOCK_PERMISSIONS: '1' } })
    expect(locked.code, locked.report).toBe(1)
    expect(locked.stderr).toContain('Permissions are locked')

    const removed = project.run(['permissions', 'allow', '--remove', 'writer', 'fs.write:out/**'])
    expect(removed.code, removed.report).toBe(0)
    expect(JSON.parse(project.run(['permissions', 'show', 'writer', '--format', 'json']).stdout).allow).toEqual([])
  })
})

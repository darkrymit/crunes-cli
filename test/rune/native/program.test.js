import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { findProgram, startOf } from '../../../src/rune/native/program.js'

const deps = (platform, existing, pathDirs) => ({ platform, env: {}, pathDirs, exists: p => existing.includes(p) })

describe('findProgram', () => {
  const WIN = ['C:\\bin\\npm.cmd', 'C:\\bin\\git.exe', 'C:\\bin\\git.cmd', 'C:\\p\\node_modules\\.bin\\git.cmd', 'C:\\p\\.venv\\Scripts\\pytest.exe']
  const win = (name, projectDir) => findProgram(name, { projectDirs: projectDir ? [projectDir] : [] }, deps('win32', WIN, ['C:\\other', 'C:\\bin']))

  it('finds .cmd files on Windows, an .exe first', () => {
    expect(win('npm')).toBe('C:\\bin\\npm.cmd')
    expect(win('npm.cmd')).toBe('C:\\bin\\npm.cmd')
    expect(win('git')).toBe('C:\\bin\\git.exe')
    expect(win('nope')).toBeNull()
  })

  it('puts the tools of a project first, only when told the project', () => {
    expect(win('git', 'C:\\p')).toBe('C:\\p\\node_modules\\.bin\\git.cmd')
    expect(win('pytest', 'C:\\p')).toBe('C:\\p\\.venv\\Scripts\\pytest.exe')
    expect(win('pytest')).toBeNull()
  })

  it('looks in the folders Unix tools are installed to', () => {
    const unix = deps('linux', ['/p/node_modules/.bin/eslint', '/p/venv/bin/pytest', '/usr/bin/git'], ['/usr/bin'])
    expect(findProgram('eslint', { projectDirs: ['/p'] }, unix)).toBe('/p/node_modules/.bin/eslint')
    expect(findProgram('pytest', { projectDirs: ['/p'] }, unix)).toBe('/p/venv/bin/pytest')
  })
})

describe('startOf', () => {
  it('leaves PATH to the system on Unix, which knows what may be started', () => {
    const unix = deps('linux', ['/usr/bin/git'], ['/usr/bin'])
    expect(startOf('git', ['log'], {}, unix)).toEqual({ command: 'git', args: ['log'], options: {} })
  })

  it('takes crunes for the one that is running', () => {
    expect(startOf('crunes', ['run', 'x'])).toEqual({ command: process.execPath, args: [process.argv[1], 'run', 'x'], options: {} })
  })

  it('takes the .cmd beside a Unix script on Windows', () => {
    const { args } = startOf('C:\\p\\mvnw', ['test'], {}, deps('win32', ['C:\\p\\mvnw', 'C:\\p\\mvnw.cmd'], []))
    expect(args.at(-1)).toBe('""C:\\p\\mvnw.cmd" test"')
  })
})

describe.runIf(process.platform === 'win32')('an argument of a batch file', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'crunes-batch-')), 'with space & 100%')
  mkdirSync(dir)
  writeFileSync(join(dir, 'show.js'), 'console.log(JSON.stringify(process.argv.slice(2)))')
  // As npm writes them: %* is read by cmd.exe a second time.
  writeFileSync(join(dir, 'tool.cmd'), '@echo off\r\nnode "%~dp0show.js" %*\r\n')

  it.each([
    'plain', 'a b', '', 'a|b', 'a & echo INJECTED', 'a&echo INJECTED', 'a" & echo INJECTED & "', 'a"b', '"', '100%', '%OS%', '%CD:~0,1%',
    'x^y', '^', 'a>b.txt', '<x', '(x)', 'a!b', '!OS!', 'C:\\dir with space\\', 'back\\"slash', '\\\\', "it's", 'ü ж 日本', '--flag=a b', '*', ';,=',
  ])('%j arrives as typed', arg => {
    const { command, args, options } = startOf(join(dir, 'tool.cmd'), [arg, 'last'])
    const result = spawnSync(command, args, { ...options, encoding: 'utf8' })
    expect(result.stderr).toBe('')
    expect(JSON.parse(result.stdout)).toEqual([arg, 'last'])
  })

  it('with a line break is refused, as cmd.exe would drop the rest', () => {
    expect(() => startOf(join(dir, 'tool.cmd'), ['a\nb'])).toThrow(/line break/)
  })
})

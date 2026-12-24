import { afterEach, describe, expect, it } from 'vitest'
import { makeProject } from './helpers.js'

let project
afterEach(() => project?.cleanup())

const SHOW = 'console.log(process.argv.slice(2).join(" ") || "bare")'
const WHERE = 'console.log(require("path").basename(process.cwd()), process.env.MODE, process.env.CRUNES_PROJECT_ROOT ? "root known" : "")'
const show = (...argv) => ({ command: './show.js', argv })

function start(runes, files = {}) {
  project = makeProject({ 'show.js': SHOW, 'where.js': WHERE, 'fail.js': 'console.log("before"); process.exit(3)', '.crunes/config.json': { runes }, ...files })
}
const run = (...args) => project.run(['run', ...args])
const expectRun = (args, stdout, code = 0) => {
  const result = run(...args)
  expect([result.stdout.replaceAll('\r', ''), result.code], result.report).toEqual([stdout, code])
  return result
}
const refused = (runes, message) => {
  start(runes)
  const result = project.run(['list'])
  expect(result.code, result.report).toBe(1)
  expect(result.stderr).toContain(message)
}

describe('cwd and env of a run', () => {
  it('start the program there, with the variables', () => {
    start({ where: { run: { command: './where.js', cwd: 'backend', env: { MODE: '${env:TEST_MODE:-test} mode' } } } }, { 'backend/x': '' })
    expectRun(['where'], 'backend test mode root known\n')
  })

  it('say when there is no such folder', () => {
    start({ where: { run: { command: './where.js', cwd: 'nope' } } })
    const result = expectRun(['where'], '', 1)
    expect(result.stderr).toMatch(/runes\["where"\]\.run\.cwd — there is no folder .*nope/)
  })

  it('find the tools installed in that folder', () => {
    start({ tool: { run: { command: 'mytool', cwd: 'backend' } } }, {
      'backend/node_modules/.bin/mytool.cmd': '@echo backend tool\r\n', 'backend/node_modules/.bin/mytool': '#!/bin/sh\necho backend tool\n',
    })
    if (process.platform === 'win32') expectRun(['tool'], 'backend tool\n')
    expect(project.run(['doctor']).stdout).toMatch(/tool → program: .*backend/)
  })

  it('are refused for a sandboxed module', () => {
    refused({ a: { run: { command: './a.rune.js', cwd: 'x' } } }, 'cwd and env are for scripts and programs')
    project.cleanup()
    refused({ a: { run: { command: 'git', env: { N: 1 } } } }, 'env must be an object with text values')
  })
})

describe('commands with a run of their own', () => {
  const dev = {
    description: 'Everyday work',
    args: {
      options: [{ flags: '--level <n>', type: 'integer' }],
      commands: [
        { name: 'test', description: 'Run the tests', run: show('test', '--'), options: [{ flags: '--watch' }], positionals: [{ spec: '[file]' }] },
        { name: 'db', commands: [{ name: 'dump', run: show('pg_dump') }] },
      ],
    },
  }

  it('get what is declared, after argv', () => {
    start({ dev })
    expectRun(['dev', 'test', 'a.js', '--watch', '--level', '2'], 'test -- --level 2 --watch a.js\n')
    expectRun(['dev', 'db', 'dump'], 'pg_dump\n')
    expect(run('dev', 'test', '--nope').code).toBe(2)
    expect(run('dev').stderr).toContain('"dev" needs a command:')
  })

  it('stand beside commands of the rune\'s own program', () => {
    start({ lab: { run: { ...show('compose'), pass: 'mapped' }, args: { commands: [{ name: 'up' }, { name: 'lint', run: show('eslint') }] } } })
    expectRun(['lab', 'up'], 'compose up\n')
    expectRun(['lab', 'lint'], 'eslint\n')
  })

  it('are shown by list, docs and doctor', () => {
    start({ dev })
    expect(project.run(['list']).stdout).toContain('commands: test, db dump (several, native)')
    expect(project.run(['docs', 'rune', 'dev']).stdout).toMatch(/test: show\.js test --; db dump: show\.js pg_dump/)
    expect(project.run(['doctor']).stdout).toMatch(/dev db dump → node/)
  })

  it('are needed by every command when the rune has no run', () => {
    refused({ dev: { args: { commands: [{ name: 'a', run: 'git' }, { name: 'b' }] } } }, 'has no run block')
    project.cleanup()
    refused({ dev: { args: { commands: [{ name: 'a', to: 'x', run: 'git' }] } } }, '"to" and "run" exclude each other')
    project.cleanup()
    refused({ dev: { args: { commands: [{ name: 'a', run: './a.rune.js' }] } } }, 'a sandboxed module needs a rune of its own')
  })
})

describe('a run that is a list', () => {
  const steps = { run: [show('one'), show('two')] }
  const failing = { args: { commands: [{ name: 'restart', run: [show('one'), './fail.js', show('never')] }] } }

  it('runs one after the other', () => {
    start({ steps })
    expectRun(['steps'], 'one\ntwo\n')
    expect(run('steps', 'extra').code).toBe(2)
    expect(run('steps', '--help').code).toBe(0)
    expect(project.run(['list']).stdout).toMatch(/show\.js one && .*show\.js two \(several, native\)/)
  })

  it('stops at the first that fails, says which, and ends with its status', () => {
    start({ dev: failing })
    const result = expectRun(['dev', 'restart'], 'one\nbefore\n', 3)
    expect(result.stderr).toContain('"dev restart" stopped at 2 of 3: fail.js (exit 3)')
    const [entry] = JSON.parse(project.run(['history', 'list', '--format', 'json']).stdout)
    expect(entry.calls.map(c => [c.run, c.exit])).toEqual([['show.js', 0], ['fail.js', 3]])
  })

  it('says where it stopped when a program is missing', () => {
    start({ steps: { run: [show('one'), 'no-such-program'] } })
    const result = expectRun(['steps'], 'one\n', 1)
    expect(result.stderr).toContain('cannot run "no-such-program" — not found.\n"steps" stopped at 2 of 2: no-such-program')
  })

  it('gives each its own section to programs', () => {
    start({ steps, dev: failing })
    const { sections } = JSON.parse(run('--format', 'json', 'steps').stdout)
    expect(sections.map(s => [s.name, s.data.content])).toEqual([['output', 'one'], ['output-2', 'two']])
    const failed = run('--format', 'jsonl', 'dev', 'restart')
    expect(failed.code, failed.report).toBe(3)
    const events = failed.stdout.trim().split('\n').map(JSON.parse)
    expect(events.map(e => e.type)).toEqual(['section', 'error'])
    expect(events[1].message).toContain('stopped at 2 of 3')
  })

  it('may start other runes', () => {
    start({ steps: { run: [show('one'), { command: 'crunes', argv: ['run', 'other'] }] }, other: { run: show('from the other rune') } })
    expectRun(['steps'], 'one\nfrom the other rune\n')
  })

  it('takes no options, also none of what it belongs to', () => {
    const text = 'starts several programs, so it cannot'
    refused({ a: { ...steps, args: { options: [{ flags: '--x' }] } } }, text)
    project.cleanup()
    refused({ a: { args: { options: [{ flags: '--x' }], commands: [{ name: 'r', run: steps.run }] } } }, text)
    project.cleanup()
    refused({ a: { run: [] } }, 'must not be an empty list')
  })
})

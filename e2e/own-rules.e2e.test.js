import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { buildProgram } from '../src/cli/program.js'
import { makeProject } from './helpers.js'

/** What we ask of runes and plugins holds for our own commands too, for every one of them. */
let project
beforeAll(() => { project = makeProject({ '.crunes/config.json': { runes: {} } }) })
afterAll(() => project?.cleanup())

const walk = (command, path = []) => command.commands.flatMap(c => [{ command: c, path: [...path, c.name()] }, ...walk(c, [...path, c.name()])])
const all = walk(buildProgram())
const groups = all.filter(({ command }) => command.commands.length)
const withJson = all.filter(({ command }) => command.options.some(o => o.long === '--format' && o.argChoices?.includes('json')))
const run = (...args) => project.run(args)

/** The one object a caller that asked for JSON gets. */
function expectError(result, code) {
  const error = JSON.parse(result.stdout)
  expect(error, result.report).toMatchObject({ type: 'error', message: expect.stringMatching(/\S/), ...(code && { code }) })
  expect(result.stderr, result.report).toMatch(/^\[err\] /)
  expect(result.code, result.report).not.toBe(0)
}

describe('a group of commands without its command', () => {
  it('crunes itself shows an overview, and its help with --help', () => {
    const overview = run()
    expect(overview.code, overview.report).toBe(0)
    expect(overview.stdout).toContain('Common commands')
    expect(overview.stderr).toBe('')
    expect(run('--help').stdout).toContain('Usage: crunes')
  })

  it.each(groups.map(({ path }) => [path.join(' '), path]))('%s shows its help and ends well', (_, path) => {
    const result = run(...path)
    expect(result.code, result.report).toBe(0)
    expect(result.stdout).toContain('Usage: crunes')
    expect(result.stderr).toBe('')
  })

  it.each(groups.map(({ path, command }) => [path.join(' '), path, command.commands[0].name()]))('%s names a mistyped command and what was meant', (_, path, first) => {
    const result = run(...path, `${first}x`, '1')
    expect(result.code, result.report).toBe(2)
    expect(result.stderr).toMatch(new RegExp(`^\\[err\\] unknown command '${first}x'`))
    expect(result.stderr).toContain(`Did you mean ${first}?`)
  })
})

describe('a command with --format json', () => {
  it.each(withJson.map(({ path }) => [path.join(' '), path]))('%s gives a mistake as data', (_, path) => {
    const result = run(...path, '--format', 'json', '--no-such-option')
    expect(result.code, result.report).toBe(2)
    expectError(result, 'USAGE_ERROR')
  })

  it.each(withJson.filter(({ path, command }) => path.at(-1) === 'list' && !command.registeredArguments.some(a => a.required)).map(({ path }) => [path.join(' '), path]))('%s gives data when there is nothing', (_, path) => {
    const result = run(...path, '--format', 'json')
    expect(result.code, result.report).toBe(0)
    expect(() => JSON.parse(result.stdout), result.report).not.toThrow()
  })

  it('gives data for an empty marketplace browse', () => {
    expect(JSON.parse(run('marketplace', 'browse', '--format', 'json').stdout)).toEqual([])
  })

  it.each([
    ['config get nope', 'NOT_FOUND'], ['history show 1', 'NOT_FOUND'], ['template list nope', 'NOT_FOUND'],
    ['docs rune nope', 'NOT_FOUND'], ['docs utils nope', 'NOT_FOUND'], ['docs library nope', 'NOT_FOUND'],
  ])('%s says what is wrong as data', (line, code) => {
    const result = run(...line.split(' '), '--format', 'json')
    const found = JSON.parse(result.stdout)
    expect(Array.isArray(found) ? found[0].error : found, result.report).toMatchObject({ code, message: expect.any(String) })
    expect(result.code, result.report).toBe(1)
  })
})

describe('a failure', () => {
  it.each([
    'cache delete nope', 'cache unset nope key', 'job kill nope', 'sqlite query nope select', 'marketplace remove nope', 'plugin enable nope',
    'plugin disable nope', 'plugin trust nope', 'plugin uninstall nope', 'plugin update nope', 'plugin install nope', 'plugin install a@b',
    'library enable nope', 'template apply nope', 'config get nope', 'config set runes.x', 'nope', 'list extra', 'completions install nope', 'run nope',
  ])('of "%s" starts with the same sign, on standard error', line => {
    const result = run('-y', ...line.split(' '))
    expect(result.stderr, result.report).toMatch(/^\[err\] \S/)
    expect(result.stderr, result.report).not.toMatch(/FATAL|error:|Error:/)
    expect(result.code, result.report).toBeGreaterThan(0)
  })

  it('in a config file gives the same object everywhere', () => {
    project.write({ '.crunes/config.json': '{ broken' })
    for (const line of ['list', 'config list', 'docs rune']) expectError(run(...line.split(' '), '--format', 'json'))
    project.write({ '.crunes/config.json': { runes: {} } })
  })
})

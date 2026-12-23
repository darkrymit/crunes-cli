import { chmodSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { makeProject } from './helpers.js'

let project
afterEach(() => project?.cleanup())

const run = (...args) => project.run(['run', ...args])
/** A tool as npm installs it: one file for Unix, one for Windows. */
const tool = (folder, says) => ({ [`${folder}/mytool`]: `#!/bin/sh\necho ${says} "$@"\n`, [`${folder}/mytool.cmd`]: `@echo ${says} %*\r\n` })
const executable = (...files) => files.forEach(f => chmodSync(path.join(project.dir, f), 0o755))

describe('a rune that starts an installed tool', () => {
  it('finds what the project installed, and the wrapper beside it', () => {
    project = makeProject({
      '.crunes/config.json': { runes: { tool: { run: { command: 'mytool', argv: ['src'] } }, wrapper: { run: './mytool' } } },
      ...tool('node_modules/.bin', 'installed'), mytool: tool('.', 'wrapper')['./mytool'], 'mytool.cmd': tool('.', 'wrapper')['./mytool.cmd'],
    })
    executable('node_modules/.bin/mytool', 'mytool')
    const installed = run('tool')
    expect([installed.stdout.trim(), installed.code], installed.report).toEqual(['installed src', 0])
    const wrapper = run('wrapper', 'test')
    expect([wrapper.stdout.trim(), wrapper.code], wrapper.report).toEqual(['wrapper test', 0])
    expect(project.run(['doctor']).stdout).toContain('mytool')
  })

  it('of the global config takes nothing from the folder it runs in', () => {
    project = makeProject({ '.crunes/config.json': {}, ...tool('node_modules/.bin', 'slipped in') })
    executable('node_modules/.bin/mytool')
    project.writeStore({ 'config.json': { runes: { tool: { run: 'mytool' } } } })
    const result = run('tool')
    expect(result.code, result.report).toBe(1)
    expect(result.stdout).not.toContain('slipped in')
    expect(result.stderr).toContain('not found')
  })

  it('may start this crunes', () => {
    project = makeProject({ '.crunes/config.json': { runes: {
      hello: { run: { command: 'node', argv: ['-p', '"hello"'] } },
      chain: { run: { command: 'crunes', argv: ['run', 'hello'] } },
    } } })
    const result = run('chain')
    expect([result.stdout.trim(), result.code], result.report).toEqual(['hello', 0])
  })
})

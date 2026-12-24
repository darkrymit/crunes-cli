import { describe, it, expect } from 'vitest'
import { hoistGlobalFlags } from '../../src/cli/argv.js'
import { closestMatch } from '../../src/shared/closest-match.js'

describe('hoistGlobalFlags', () => {
  it('hoists global flags placed after run and before rune key', () => {
    expect(hoistGlobalFlags(['node', 'cli', 'run', '--cwd', './dir', '-p', '-s', 'layout', 'm']))
      .toEqual(['node', 'cli', '--cwd', './dir', '-p', 'run', '-s', 'layout', 'm'])
  })

  it('keeps global-looking flags after the rune key untouched', () => {
    expect(hoistGlobalFlags(['node', 'cli', 'run', 'm', '--cwd', '/other', '-p']))
      .toEqual(['node', 'cli', 'run', 'm', '--cwd', '/other', '-p'])
  })

  it('hoists global flags on non-run subcommands', () => {
    expect(hoistGlobalFlags(['node', 'cli', 'cache', 'list', '--plugin', '--cwd', './proj', '-p']))
      .toEqual(['node', 'cli', '--cwd', './proj', '-p', 'cache', 'list', '--plugin'])
  })

  it('reads -v as --verbose after a command, --version without one, and leaves a rune its own', () => {
    expect(hoistGlobalFlags(['node', 'cli', 'run', '-v', 'm'])).toEqual(['node', 'cli', '--verbose', 'run', 'm'])
    expect(hoistGlobalFlags(['node', 'cli', '-v'])).toEqual(['node', 'cli', '-v'])
    expect(hoistGlobalFlags(['node', 'cli', 'run', 'm', '-v'])).toEqual(['node', 'cli', 'run', 'm', '-v'])
  })

  it('handles --cwd=val inline form', () => {
    expect(hoistGlobalFlags(['node', 'cli', 'run', '--cwd=./dir', 'm']))
      .toEqual(['node', 'cli', '--cwd=./dir', 'run', 'm'])
  })

  it('does not hoist flags inside completions command', () => {
    expect(hoistGlobalFlags(['node', 'cli', 'completions', 'zsh', 'crunes', 'run', '-p']))
      .toEqual(['node', 'cli', 'completions', 'zsh', 'crunes', 'run', '-p'])
  })
})

describe('closestMatch', () => {
  it('suggests close command or flag names', () => {
    expect(closestMatch('rnu', ['run', 'repl', 'list'])).toBe('run')
    expect(closestMatch('--formt', ['--format', '--section', '--cwd'])).toBe('--format')
  })

  it('returns null when nothing is close', () => {
    expect(closestMatch('zzzzzzz', ['run', 'list'])).toBeNull()
  })
})

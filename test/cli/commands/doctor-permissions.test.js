import { describe, it, expect } from 'vitest'
import { collectPermissionWarnings } from '../../../src/cli/commands/doctor.js'

describe('collectPermissionWarnings', () => {
  it('reports misspelled and missing-value permissions across run and repl, allow and deny', () => {
    const config = {
      runes: {
        notes: {
          run: {
            command: 'notes.rune.js',
            permissions: {
              allow: ['fs.raed:src/**', 'fs.read', 'fs.read:docs/**'],
              deny: ['shel.run:rm *'],
            },
          },
          repl: {
            command: 'notes.rune.js',
            permissions: { allow: ['env.raed:HOME'] },
          },
        },
      },
    }
    const warnings = collectPermissionWarnings(config)
    expect(warnings).toHaveLength(4)
    expect(warnings[0]).toContain('runes["notes"].run.permissions.allow')
    expect(warnings[0]).toContain('Did you mean "fs.read"?')
    expect(warnings[1]).toContain('needs a value after a colon')
    expect(warnings[2]).toContain('runes["notes"].run.permissions.deny')
    expect(warnings[2]).toContain('Did you mean "shell.run"?')
    expect(warnings[3]).toContain('runes["notes"].repl.permissions.allow')
    expect(warnings[3]).toContain('Did you mean "env.read"?')
  })

  it('stays quiet for valid core grants, wildcards, and installed library permissions', () => {
    const config = {
      runes: {
        dbq: {
          run: {
            command: 'dbq.rune.js',
            permissions: { allow: ['fs.read:docs/**', '*', 'db.connect:postgres://local'] },
          },
        },
      },
    }
    expect(collectPermissionWarnings(config, {}, ['db'])).toEqual([])
  })
})

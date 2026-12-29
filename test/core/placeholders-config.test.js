import { describe, it, expect, afterEach } from 'vitest'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { validateConfig } from '../../src/core/config.js'
import { validateManifest } from '../../src/package/manifest.js'
import { computeEffectivePermissions } from '../../src/rune/permissions/permissions.js'
import { formatConsentScreen } from '../../src/package/consent.js'
import { collectSkippedRules } from '../../src/cli/commands/doctor.js'
import { runRunBlock } from '../../src/rune/native/run-block.js'

const UNSET = 'CRUNES_TEST_UNSET'

describe('config layers', () => {
  it('refuse a placeholder they do not know, naming the file and the setting', () => {
    expect(() => validateConfig({ runes: { r: { run: { command: 'r.rune.js', permissions: { allow: ['fs.read:${HOME}/**'] } } } } }))
      .toThrow(/config\.json: runes\["r"\]\.run\.permissions.*\$\{env:HOME\}/)
    expect(() => validateConfig({ runes: { r: { run: 'r.rune.js', vars: { a: '${vars:b}' } } } })).toThrow(/runes\["r"\]\.vars/)
    expect(() => validateConfig({ runes: { r: { run: { command: 'git', argv: ['${nope}'] } } } })).toThrow(/runes\["r"\]\.run\.argv/)
  })

  it('load without the env value being set', () => {
    expect(() => validateConfig({ runes: { r: { run: 'r.rune.js', vars: { a: `\${env:${UNSET}}` } } } })).not.toThrow()
  })
})

describe('plugin manifest', () => {
  const manifest = ({ allow = [], vars }) => ({ format: '1', kind: 'plugin', runes: { r: { run: { command: 'r.rune.js', permissions: { allow } }, vars } } })

  it('takes env and vars in rules', () => {
    expect(() => validateManifest(manifest({ allow: ['fs.read:${env:X}/**', 'fs.read:${vars:roots}/**'], vars: { roots: ['a'] } }))).not.toThrow()
  })

  it('refuses env in default vars, which the consent screen would not show', () => {
    expect(() => validateManifest(manifest({ vars: { key: '${env:SECRET}' } }))).toThrow(/rune "r".*vars.*env\.read/)
  })

  it('refuses a placeholder it does not know', () => {
    expect(() => validateManifest(manifest({ allow: ['fs.read:${HOME}'] }))).toThrow('${env:HOME}')
  })
})

describe('effective permissions', () => {
  it('fill a plugin rule from the vars the project sets, before normalizing', () => {
    const plugin = { run: { allow: ['fs.glob:${vars:roots}/**/*.md', 'fs.read:${vars:roots}/**'] } }
    expect(computeEffectivePermissions(plugin, undefined, 'run', { roots: ['docs/knowledge-bases', 'b'] }).allow)
      .toEqual(['fs.glob:.::docs/knowledge-bases/**/*.md', 'fs.glob:.::b/**/*.md', 'fs.read:./docs/knowledge-bases/**', 'fs.read:./b/**'])
  })

  it('let a project remove a plugin rule as the plugin wrote it', () => {
    const plugin = { run: { allow: ['fs.read:${vars:roots}/**', 'shell.run:git *'] } }
    expect(computeEffectivePermissions(plugin, { run: { 'allow-': ['fs.read:${vars:roots}/**'] } }, 'run', { roots: ['a'] }).allow)
      .toEqual(['shell.run:git *'])
  })
})

describe('native rune', () => {
  afterEach(() => { delete process.env.CRUNES_TEST_SET })

  it('receives filled arguments and vars', async () => {
    process.env.CRUNES_TEST_SET = 'from-env'
    const dir = mkdtempSync(join(tmpdir(), 'crunes-ph-'))
    writeFileSync(join(dir, 'echo.js'), 'console.log(JSON.stringify([process.argv.slice(2), JSON.parse(process.env.CRUNES_VARS)]))')
    const entry = {
      run: { command: './echo.js', argv: ['${vars:files}', '${env:CRUNES_TEST_SET}'] },
      vars: { files: ['a', 'b'], where: '${env:CRUNES_TEST_SET}' },
    }
    const out = await runRunBlock({ dir, key: 'r', args: ['own'], entry, configDir: dir, instanceId: '1', opts: { stdin: 'ignore' } })
    expect(JSON.parse(out)).toEqual([['a', 'b', 'from-env', 'own'], { files: ['a', 'b'], where: 'from-env' }])
  })
})

describe('what a user is shown', () => {
  it('the consent screen gives the rule as written and its value today', () => {
    const screen = formatConsentScreen('p', {
      format: '1',
      runes: {
        r: {
          vars: { roots: ['docs/knowledge-bases'] },
          run: { command: 'r.rune.js', permissions: { allow: ['fs.read:${vars:roots}/**', `fs.read:\${env:${UNSET}}/**`] } },
        },
      },
    })
    expect(screen).toContain('fs.read:${vars:roots}/**')
    expect(screen).toContain('today: fs.read:docs/knowledge-bases/**')
    expect(screen).toContain(`today: nothing, ${UNSET} is not set`)
  })

  it('doctor lists skipped rules and rules that cannot be filled', () => {
    const rune = allow => ({ run: { command: 'x.rune.js', permissions: { allow } } })
    const config = { runes: { a: rune([`fs.read:\${env:${UNSET}}/**`, 'fs.read:x']), b: rune(['fs.read:${vars:nope}']) } }
    const found = collectSkippedRules(config, { 'mp@p:r': rune([`fs.read:\${env:${UNSET}}`]) })
    expect(found).toHaveLength(3)
    expect(found[0]).toContain(`${UNSET} is not set`)
    expect(found[1]).toContain('no var "nope"')
    expect(found[2]).toContain('mp@p:r')
  })
})

import { describe, it, expect } from 'vitest'
import { collectExtendWarnings } from '../../../src/cli/commands/doctor.js'

const plugin = { run: { command: 'r.rune.js', permissions: { allow: ['fs.read:a', 'fs.read:b'] } }, vars: { enable: ['logs'] } }
const key = 'mp@p:r'
const layer = (name, entry) => ({ name, raw: { runes: { [key]: entry } } })

describe('collectExtendWarnings', () => {
  it('warns when a plain allow hides grants the plugin ships', () => {
    const [warning, ...rest] = collectExtendWarnings([layer('config.json', { run: { permissions: { allow: ['fs.read:a', 'fs.read:c'] } } })], { [key]: plugin })
    expect(rest).toEqual([])
    expect(warning).toContain('config.json')
    expect(warning).toContain('1 of the plugin\'s 2')
    expect(warning).toContain('"allow+"')
  })

  it('warns when a removal matches nothing, against the value that layer actually sees', () => {
    const warnings = collectExtendWarnings([
      layer('config.json', { vars: { 'enable+': ['sql'] }, run: { permissions: { 'allow-': ['/zzz/', 'fs.read:a'] } } }),
      layer('config.local.json', { vars: { 'enable-': ['sql', 'gone'] } }),
    ], { [key]: plugin })
    expect(warnings).toHaveLength(2)
    expect(warnings.join('\n')).toContain('/zzz/')
    expect(warnings.join('\n')).toContain('gone')
  })

  it('is silent for allow+, and for a plain allow on a rune no plugin provides', () => {
    expect(collectExtendWarnings([layer('config.json', { run: { permissions: { 'allow+': ['fs.read:c'] } } })], { [key]: plugin })).toEqual([])
    expect(collectExtendWarnings([{ name: 'config.json', raw: { runes: { r: { run: { command: 'r.rune.js', permissions: { allow: ['fs.read:a'] } } } } } }], {})).toEqual([])
  })
})

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import os from 'node:os'
import path from 'node:path'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { collectRegistryWarnings } from '../../../src/cli/commands/doctor.js'

describe('doctor collectRegistryWarnings', () => {
  let tmp
  let prevStore

  beforeEach(() => {
    tmp = mkdtempSync(path.join(os.tmpdir(), 'crunes-doctor-reg-'))
    prevStore = process.env.CRUNES_STORE
    process.env.CRUNES_STORE = path.join(tmp, 'store')
    mkdirSync(process.env.CRUNES_STORE, { recursive: true })
  })

  afterEach(() => {
    if (prevStore === undefined) delete process.env.CRUNES_STORE
    else process.env.CRUNES_STORE = prevStore
    rmSync(tmp, { recursive: true, force: true })
  })

  it('warns when legacy 0.14 plugins.json exists without packages.json', async () => {
    writeFileSync(path.join(process.env.CRUNES_STORE, 'plugins.json'), '{}')
    const warnings = await collectRegistryWarnings({ runes: {} })
    expect(warnings.some(w => w.includes('Legacy 0.14 store'))).toBe(true)
  })

  it('warns when an enabled plugin is absent from packages.json', async () => {
    writeFileSync(path.join(process.env.CRUNES_STORE, 'packages.json'), JSON.stringify({ format: '1', plugins: {}, libraries: {} }))
    const warnings = await collectRegistryWarnings({ runes: {}, plugins: { 'crunes@knowledge-base': true } })
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('Enabled plugin "crunes@knowledge-base" is not installed')
  })

  it('emits no warnings when enabled plugins are installed in packages.json', async () => {
    writeFileSync(path.join(process.env.CRUNES_STORE, 'packages.json'), JSON.stringify({
      format: '1',
      plugins: { 'crunes@knowledge-base': { version: '1.0.0', path: '/tmp/knowledge-base' } },
      libraries: {},
    }))
    const warnings = await collectRegistryWarnings({ runes: {}, plugins: { 'crunes@knowledge-base': true } })
    expect(warnings).toEqual([])
  })
})

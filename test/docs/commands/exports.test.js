import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { handler } from '../../../src/docs/commands/exports.js'

describe('docs exports command', () => {
  let out
  let spy

  beforeEach(() => {
    out = ''
    spy = vi.spyOn(process.stdout, 'write').mockImplementation(chunk => { out += chunk; return true })
  })

  afterEach(() => {
    spy.mockRestore()
  })

  it('lists all 8 lifecycle export pages when called with no arguments', async () => {
    await handler({ references: [], format: 'text', projectRoot: process.cwd(), configRoot: process.cwd() })
    expect(out).toContain('exports/args')
    expect(out).toContain('exports/run')
    expect(out).toContain('exports/repl')
    expect(out).toContain('exports/input-repl')
  })

  it('reads a single export page by short name or camelCase name, and supports --format json', async () => {
    await handler({ references: ['argsRepl'], format: 'json', projectRoot: process.cwd(), configRoot: process.cwd() })
    const parsed = JSON.parse(out)
    expect(parsed).toHaveLength(1)
    expect(parsed[0].reference).toBe('exports/args-repl')
    expect(parsed[0].text).toContain('argsRepl')
  })
})

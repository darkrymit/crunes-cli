import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { handler, parseBenchArgs } from '../../../src/rune/commands/benchmark.js'

// Measuring, failing runes and unknown runes are covered with the built program in e2e/commands.e2e.test.js.

beforeEach(() => {
  vi.spyOn(process, 'exit').mockImplementation(code => { throw new Error(`process.exit(${code})`) })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => { vi.restoreAllMocks() })

describe('parseBenchArgs', () => {
  it('parses a bare key with defaults', () => {
    expect(parseBenchArgs(['api'])).toEqual({ key: 'api', runeArgs: [], runs: 1, warmup: false, sections: null, format: 'text' })
  })

  it('reads options before the key, with a space or an equals sign', () => {
    expect(parseBenchArgs(['--runs', '5', '--warmup', '-s', 'a,b', '--format=json', 'api']))
      .toMatchObject({ key: 'api', runs: 5, warmup: true, sections: ['a', 'b'], format: 'json' })
    expect(parseBenchArgs(['--runs=3', '--section=a', 'api'])).toMatchObject({ runs: 3, sections: ['a'] })
  })

  it('passes everything after the key to the rune', () => {
    expect(parseBenchArgs(['api', '--runs', '5', '--help', '+'])).toMatchObject({ runs: 1, runeArgs: ['--runs', '5', '--help', '+'] })
  })

  it('returns a null key for no arguments', () => {
    expect(parseBenchArgs([]).key).toBeNull()
  })

  it('refuses an option it does not have, or one without its value', () => {
    expect(() => parseBenchArgs(['--bogus', 'api'])).toThrow('process.exit(2)')
    expect(() => parseBenchArgs(['--runs'])).toThrow('process.exit(2)')
  })
})

describe('handler — wrong calls exit 2', () => {
  it.each([0, -3, NaN, 1.5])('--runs %s', async runs => {
    await expect(handler({ key: 'api', runs })).rejects.toThrow('process.exit(2)')
  })

  it('a missing key or an unknown format', async () => {
    await expect(handler({ key: null })).rejects.toThrow('process.exit(2)')
    await expect(handler({ key: 'api', format: 'xml' })).rejects.toThrow('process.exit(2)')
  })
})

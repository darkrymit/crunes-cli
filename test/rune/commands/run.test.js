import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

vi.mock('../../../src/core/config.js', () => ({ loadConfig: vi.fn() }))
vi.mock('../../../src/rune/enumerate.js', () => ({ enumerateRunes: async config => Object.keys(config.runes).map(key => ({ key })) }))
vi.mock('../../../src/rune/resolver.js', () => ({
  runRune: vi.fn(),
  describeConfigLayers: vi.fn(() => 'project config (/fake)'),
}))

import { loadConfig } from '../../../src/core/config.js'
import { runRune } from '../../../src/rune/resolver.js'
import { handler, parseRunArgs } from '../../../src/rune/commands/run.js'

describe('parseRunArgs', () => {
  const savedFormat = process.env.CRUNES_FORMAT
  afterEach(() => {
    if (savedFormat === undefined) delete process.env.CRUNES_FORMAT
    else process.env.CRUNES_FORMAT = savedFormat
    vi.restoreAllMocks()
  })

  it('parses single bare key with defaults', () => {
    delete process.env.CRUNES_FORMAT
    expect(parseRunArgs(['api'])).toEqual({
      key: 'api',
      sections: null,
      runeArgs: [],
      format: 'text',
    })
  })

  it('uses CRUNES_FORMAT env as default format', () => {
    process.env.CRUNES_FORMAT = 'json'
    expect(parseRunArgs(['api']).format).toBe('json')
  })

  it('extracts --format before key', () => {
    const result = parseRunArgs(['--format', 'jsonl', 'api'])
    expect(result).toEqual({
      key: 'api',
      sections: null,
      runeArgs: [],
      format: 'jsonl',
    })
  })

  it('extracts --format=json before key', () => {
    expect(parseRunArgs(['--format=json', 'api']).format).toBe('json')
  })

  it('extracts -s and --section before key', () => {
    expect(parseRunArgs(['-s', 'a,b', 'api'])).toEqual({
      key: 'api',
      sections: ['a', 'b'],
      runeArgs: [],
      format: 'text',
    })
    expect(parseRunArgs(['--section=summary', 'api']).sections).toEqual(['summary'])
    expect(parseRunArgs(['-s=s1,s2', 'api']).sections).toEqual(['s1', 's2'])
  })

  it('passes all flags after key to runeArgs verbatim', () => {
    const result = parseRunArgs(['api', '-s', 'foo', '--format', 'jsonl', '--help'])
    expect(result).toEqual({
      key: 'api',
      sections: null,
      runeArgs: ['-s', 'foo', '--format', 'jsonl', '--help'],
      format: 'text',
    })
  })

  it('passes + and -- through as runeArgs', () => {
    expect(parseRunArgs(['api', '+', 'git']).runeArgs).toEqual(['+', 'git'])
    expect(parseRunArgs(['api', '--', '--format', 'json']).runeArgs).toEqual(['--', '--format', 'json'])
  })

  it('exits 2 on unknown flag before key', async () => {
    const { output } = await import('../../../src/shared/output.js')
    vi.spyOn(process, 'exit').mockImplementation((code) => { throw new Error(`exit(${code})`) })
    const errorSpy = vi.spyOn(output, 'error').mockImplementation(() => {})
    vi.spyOn(output, 'info').mockImplementation(() => {})

    expect(() => parseRunArgs(['--bogus', 'api'])).toThrow('exit(2)')
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Unknown option or misplaced flag: "--bogus"'))
  })

  it('exits 2 on invalid --format', async () => {
    const { output } = await import('../../../src/shared/output.js')
    vi.spyOn(process, 'exit').mockImplementation((code) => { throw new Error(`exit(${code})`) })
    const errorSpy = vi.spyOn(output, 'error').mockImplementation(() => {})
    vi.spyOn(output, 'info').mockImplementation(() => {})

    expect(() => parseRunArgs(['--format', 'bogus', 'api'])).toThrow('exit(2)')
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Invalid format "bogus"'))
  })
})

describe('handler — configRoot resolution', () => {
  beforeEach(() => {
    loadConfig.mockReturnValue({ runes: { docs: { path: 'runes/docs.js' } } })
    runRune.mockResolvedValue([])
    vi.spyOn(process.stdout, 'write').mockImplementation(() => {})
  })

  afterEach(() => { vi.clearAllMocks(); vi.restoreAllMocks() })

  it('loads config from configRoot when it differs from projectRoot', async () => {
    await handler({ key: 'docs', projectRoot: '/project', configRoot: '/config-repo' })
    expect(loadConfig).toHaveBeenCalledWith('/config-repo')
  })

  it('passes configDir to runRune when configRoot is set', async () => {
    await handler({ key: 'docs', projectRoot: '/project', configRoot: '/config-repo' })
    expect(runRune).toHaveBeenCalledWith(
      '/project',
      expect.anything(),
      'docs',
      [],
      expect.objectContaining({ configDir: '/config-repo' })
    )
  })

  it('falls back to projectRoot for configRoot when not provided', async () => {
    await handler({ key: 'docs', projectRoot: '/project' })
    expect(loadConfig).toHaveBeenCalledWith('/project')
  })
})

describe('handler — section filtering and formats', () => {
  beforeEach(() => {
    loadConfig.mockReturnValue({ runes: { docs: { path: 'runes/docs.js' } } })
    vi.spyOn(process.stdout, 'write').mockImplementation(() => {})
    vi.spyOn(process.stderr, 'write').mockImplementation(() => {})
    vi.spyOn(process, 'exit').mockImplementation(() => {})
  })

  afterEach(() => { vi.clearAllMocks(); vi.restoreAllMocks() })

  const makeSections = (...names) =>
    names.map(name => ({ name, title: undefined, attrs: {}, data: { type: 'markdown', content: name } }))

  it('passes all sections when no filter given', async () => {
    runRune.mockResolvedValue(makeSections('intro', 'detail'))
    let written = ''
    vi.spyOn(process.stdout, 'write').mockImplementation(s => { written += s })
    await handler({ key: 'docs', format: 'jsonl' })
    const events = written.split('\n').filter(Boolean).map(JSON.parse)
    expect(events).toHaveLength(2)
    expect(events.map(e => e.section.name)).toEqual(['intro', 'detail'])
  })

  it('exact name and glob filter keep matching sections', async () => {
    runRune.mockResolvedValue(makeSections('api-auth', 'api-users', 'errors'))
    let written = ''
    vi.spyOn(process.stdout, 'write').mockImplementation(s => { written += s })
    await handler({ key: 'docs', sections: ['api-*'], format: 'jsonl' })
    const events = written.split('\n').filter(Boolean).map(JSON.parse)
    expect(events.map(e => e.section.name)).toEqual(['api-auth', 'api-users'])
  })

  it('fails with the available section names when a filter matches nothing', async () => {
    const { output } = await import('../../../src/shared/output.js')
    const errorSpy = vi.spyOn(output, 'error').mockImplementation(() => {})
    runRune.mockResolvedValue(makeSections('summary', 'deps'))

    await handler({ key: 'docs', sections: ['nonexistent'], format: 'text' })
    const status = process.exitCode
    process.exitCode = undefined
    expect(status).toBe(1)
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('summary, deps'))
  })

  it('outputs single JSON document for --format json', async () => {
    runRune.mockResolvedValue(makeSections('summary', 'detail'))
    let written = ''
    vi.spyOn(process.stdout, 'write').mockImplementation(s => { written += s })
    await handler({ key: 'docs', sections: ['summary'], format: 'json' })
    const doc = JSON.parse(written)
    expect(doc.rune).toBe('docs')
    expect(doc.sections).toHaveLength(1)
    expect(doc.sections[0].name).toBe('summary')
  })

  it('passes rune args to runRune verbatim', async () => {
    runRune.mockResolvedValue([])
    await handler({ key: 'docs', runeArgs: ['--flag', 'val'] })
    expect(runRune).toHaveBeenCalledWith(
      expect.anything(), expect.anything(), 'docs', ['--flag', 'val'], expect.anything()
    )
  })
})

describe('handler — progressive streaming and console logs', () => {
  beforeEach(() => {
    loadConfig.mockReturnValue({ runes: { docs: { path: 'runes/docs.js' } } })
    vi.spyOn(process.stdout, 'write').mockImplementation(() => {})
    vi.spyOn(process.stderr, 'write').mockImplementation(() => {})
    vi.spyOn(process, 'exit').mockImplementation(() => {})
  })

  afterEach(() => { vi.clearAllMocks(); vi.restoreAllMocks() })

  it('outputs console logs progressively and formats as JSON Lines', async () => {
    runRune.mockImplementation(async (dir, config, key, args, opts) => {
      opts.onEvent({ type: 'log', level: 'log', message: 'started' })
      opts.onEvent({ type: 'log', level: 'error', message: 'warning' })
      opts.onEvent({ type: 'section', section: { name: 'sec1', data: { type: 'markdown', content: 'c1' } } })
      return [{ name: 'sec2', data: { type: 'markdown', content: 'c2' } }]
    })

    let stdoutWritten = ''
    vi.spyOn(process.stdout, 'write').mockImplementation(s => { stdoutWritten += s })

    await handler({ key: 'docs', format: 'jsonl' })

    const lines = stdoutWritten.split('\n').filter(Boolean).map(JSON.parse)
    expect(lines).toHaveLength(4)
    expect(lines[0]).toMatchObject({ type: 'log', level: 'log', message: 'started' })
    expect(lines[1]).toMatchObject({ type: 'log', level: 'error', message: 'warning' })
    expect(lines[2]).toEqual({ type: 'section', instance: '1', section: { name: 'sec1', data: { type: 'markdown', content: 'c1' } } })
    expect(lines[3]).toEqual({
      type: 'section',
      rune: 'docs',
      instance: '1',
      section: { name: 'sec2', data: { type: 'markdown', content: 'c2' } },
    })
  })

  it('a log line in text mode goes to standard error, unlabelled', async () => {
    runRune.mockImplementation(async (dir, config, key, args, opts) => {
      opts.onEvent({ type: 'log', level: 'info', message: 'hello', rune: 'docs', instanceId: '1' })
      opts.onEvent({ type: 'section', section: { name: 'sec1', data: { type: 'markdown', content: 'c1' } }, rune: 'docs', instanceId: '1' })
      return []
    })
    let stdoutWritten = ''
    let stderrWritten = ''
    vi.spyOn(process.stdout, 'write').mockImplementation(s => { stdoutWritten += s })
    vi.spyOn(process.stderr, 'write').mockImplementation(s => { stderrWritten += s })
    await handler({ key: 'docs', format: 'text' })
    expect(stderrWritten).toBe('hello\n')
    expect(stdoutWritten).toBe('c1\n\n')
  })

  it('filters progressive JSONL section events when section filter is present', async () => {
    runRune.mockImplementation(async (dir, config, key, args, opts) => {
      opts.onEvent({ type: 'section', section: { name: 'matching-sec', data: { type: 'markdown', content: 'c1' } } })
      opts.onEvent({ type: 'section', section: { name: 'other-sec', data: { type: 'markdown', content: 'c2' } } })
      return []
    })

    let stdoutWritten = ''
    vi.spyOn(process.stdout, 'write').mockImplementation(s => { stdoutWritten += s })

    await handler({ key: 'docs', sections: ['matching-sec'], format: 'jsonl' })

    const lines = stdoutWritten.split('\n').filter(Boolean).map(JSON.parse)
    expect(lines).toHaveLength(1)
    expect(lines[0].section.name).toBe('matching-sec')
  })
})

describe('handler — usage and error codes', () => {
  beforeEach(() => {
    vi.spyOn(process, 'exit').mockImplementation((code) => { throw new Error(`exit(${code})`) })
  })

  afterEach(() => { vi.clearAllMocks(); vi.restoreAllMocks() })

  it('exits 2 when key is missing', async () => {
    const { output } = await import('../../../src/shared/output.js')
    const errorSpy = vi.spyOn(output, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await expect(handler({ key: null, format: 'text' })).rejects.toThrow('exit(2)')
    expect(errorSpy).toHaveBeenCalledWith('Missing required argument: <rune>')
  })

  it('exits 2 on invalid format', async () => {
    const { output } = await import('../../../src/shared/output.js')
    const errorSpy = vi.spyOn(output, 'error').mockImplementation(() => {})

    await expect(handler({ key: 'docs', format: 'bogus' })).rejects.toThrow('exit(2)')
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Invalid format "bogus"'))
  })

  it('emits JSONL error event on unknown key', async () => {
    const { output } = await import('../../../src/shared/output.js')
    vi.spyOn(output, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
    loadConfig.mockReturnValue({ runes: {} })
    runRune.mockResolvedValue(null)

    let stdoutWritten = ''
    vi.spyOn(process.stdout, 'write').mockImplementation(s => { stdoutWritten += s })

    await expect(handler({ key: 'missing', format: 'jsonl' })).rejects.toThrow('exit(1)')
    const errEvent = JSON.parse(stdoutWritten.trim())
    expect(errEvent).toMatchObject({ type: 'error', code: 'UNKNOWN_RUNE', hint: 'crunes list' })
  })
})

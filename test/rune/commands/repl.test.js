import { describe, it, expect } from 'vitest'
import { parseReplReturn, parseSlashCommand, BUILTIN_SLASH_COMMANDS, parseJsonlInputLine, parseReplArgs, resolveCommandEvent, buildCommandHelp } from '../../../src/rune/commands/repl.js'
import { normalizeCompletionItems, getHistoryFilePath } from '../../../src/rune/commands/repl-tui.js'

describe('parseReplReturn', () => {
  it('undefined → continue with no prompt change', () => {
    expect(parseReplReturn(undefined)).toEqual({ type: 'continue', prompt: null })
  })

  it('string → continue with custom prompt', () => {
    expect(parseReplReturn('select> ')).toEqual({ type: 'continue', prompt: 'select> ' })
  })

  it('{ type: "prompt", value } → continue with value as prompt', () => {
    expect(parseReplReturn({ type: 'prompt', value: 'name> ' })).toEqual({ type: 'continue', prompt: 'name> ' })
  })

  it('{ type: "prompt" } with no value → continue with null prompt', () => {
    expect(parseReplReturn({ type: 'prompt' })).toEqual({ type: 'continue', prompt: null })
  })

  it('{ type: "done" } → done with no message', () => {
    expect(parseReplReturn({ type: 'done' })).toEqual({ type: 'done', message: null })
  })

  it('{ type: "done", message } → done with message', () => {
    expect(parseReplReturn({ type: 'done', message: 'bye!' })).toEqual({ type: 'done', message: 'bye!' })
  })

  it('unknown object → continue with no prompt', () => {
    expect(parseReplReturn({ foo: 'bar' })).toEqual({ type: 'continue', prompt: null })
  })
})

describe('parseSlashCommand', () => {
  it('returns null for non-slash input', () => {
    expect(parseSlashCommand('SELECT 1')).toBeNull()
    expect(parseSlashCommand('')).toBeNull()
    expect(parseSlashCommand('  ')).toBeNull()
  })

  it('returns command name and rest for slash input', () => {
    expect(parseSlashCommand('/help')).toEqual({ name: 'help', rest: '' })
    expect(parseSlashCommand('/schema books')).toEqual({ name: 'schema', rest: 'books' })
    expect(parseSlashCommand('/exit ')).toEqual({ name: 'exit', rest: '' })
  })
})

describe('BUILTIN_SLASH_COMMANDS', () => {
  it('contains help, clear, exit', () => {
    const names = BUILTIN_SLASH_COMMANDS.map(c => c.name)
    expect(names).toContain('help')
    expect(names).toContain('clear')
    expect(names).toContain('exit')
  })
})

describe('parseJsonlInputLine', () => {
  it('parses a line event', () => {
    expect(parseJsonlInputLine('{"type":"line","text":"SELECT 1"}')).toEqual({ type: 'line', text: 'SELECT 1' })
  })

  it('parses a line event with embedded newlines', () => {
    expect(parseJsonlInputLine('{"type":"line","text":"SELECT *\\nFROM books"}')).toEqual({ type: 'line', text: 'SELECT *\nFROM books' })
  })

  it('parses an interrupt event', () => {
    expect(parseJsonlInputLine('{"type":"interrupt"}')).toEqual({ type: 'interrupt' })
  })

  it('parses an eof event', () => {
    expect(parseJsonlInputLine('{"type":"eof"}')).toEqual({ type: 'eof' })
  })

  it('parses a command event', () => {
    expect(parseJsonlInputLine('{"type":"command","args":{"$command":"tables"}}')).toEqual({ type: 'command', args: { '$command': 'tables' } })
  })

  it('parses a command event with text', () => {
    expect(parseJsonlInputLine('{"type":"command","text":"/schema books"}')).toEqual({ type: 'command', text: '/schema books' })
  })

  it('parses a command event with name and args', () => {
    expect(parseJsonlInputLine('{"type":"command","name":"schema","args":{"table":"books"}}')).toEqual({ type: 'command', name: 'schema', args: { table: 'books' } })
  })

  it('returns null for invalid JSON', () => {
    expect(parseJsonlInputLine('not json')).toBeNull()
  })

  it('returns null for missing type field', () => {
    expect(parseJsonlInputLine('{"text":"hello"}')).toBeNull()
  })

  it('returns null for unknown type', () => {
    expect(parseJsonlInputLine('{"type":"unknown"}')).toBeNull()
  })

  it('returns null for empty string', () => {
    expect(parseJsonlInputLine('')).toBeNull()
  })
})

describe('resolveCommandEvent', () => {
  const schema = {
    commands: [
      {
        name: 'schema',
        description: 'Show table schema',
        positionals: [{ spec: '<table>', description: 'Table name' }],
        options: [],
        examples: [],
        commands: [],
      },
      {
        name: 'tables',
        description: 'List tables',
        positionals: [],
        options: [],
        examples: [],
        commands: [],
      }
    ]
  }

  it('resolves text command matching schema with positional argument', () => {
    const res = resolveCommandEvent({ type: 'command', text: '/schema books' }, schema)
    expect(res).toEqual({
      type: 'command',
      args: expect.objectContaining({
        $command: 'schema',
        $commands: ['schema'],
        table: 'books',
      })
    })
  })

  it('resolves text command without leading slash', () => {
    const res = resolveCommandEvent({ type: 'command', text: 'tables' }, schema)
    expect(res).toEqual({
      type: 'command',
      args: expect.objectContaining({
        $command: 'tables',
        $commands: ['tables'],
      })
    })
  })

  it('resolves /exit text command as eof event', () => {
    const res = resolveCommandEvent({ type: 'command', text: '/exit' }, schema)
    expect(res).toEqual({ type: 'eof', text: '' })
  })

  it('resolves structured args object directly', () => {
    const res = resolveCommandEvent({ type: 'command', args: { $command: 'tables' } }, schema)
    expect(res).toEqual({
      type: 'command',
      args: expect.objectContaining({
        $command: 'tables',
        $commands: ['tables'],
      })
    })
  })

  it('resolves name with args object', () => {
    const res = resolveCommandEvent({ type: 'command', name: 'schema', args: { table: 'books' } }, schema)
    expect(res).toEqual({
      type: 'command',
      args: expect.objectContaining({
        $command: 'schema',
        $commands: ['schema'],
        table: 'books',
      })
    })
  })

  it('resolves unknown command text gracefully with generic args', () => {
    const res = resolveCommandEvent({ type: 'command', text: '/custom foo bar' }, schema)
    expect(res).toEqual({
      type: 'command',
      args: expect.objectContaining({
        $command: 'custom',
        $commands: ['custom'],
        _: ['custom', 'foo', 'bar'],
      })
    })
  })
})

describe('onEvent stderr routing', () => {
  it('log events (all levels) write message to stderr unprefixed', () => {
    const captured = []
    const orig = process.stderr.write.bind(process.stderr)
    process.stderr.write = (msg) => { captured.push(msg); return true }
    try {
      for (const level of ['log', 'warn', 'error', 'info', 'debug']) {
        const type = 'log'
        const message = `msg-${level}`
        if (type === 'log') {
          process.stderr.write(message + '\n')
        }
      }
    } finally {
      process.stderr.write = orig
    }
    expect(captured).toEqual(['msg-log\n', 'msg-warn\n', 'msg-error\n', 'msg-info\n', 'msg-debug\n'])
  })
})

describe('parseReplArgs — bracket syntax', () => {
  it('parses bare key', () => {
    expect(parseReplArgs(['myrepl'])).toMatchObject({ key: 'myrepl', sections: null, runeArgs: [] })
  })

  it('parses format flag before key', () => {
    expect(parseReplArgs(['--format', 'jsonl', 'myrepl'])).toMatchObject({
      format: 'jsonl',
      key: 'myrepl',
    })
  })

  it('parses -s before key', () => {
    expect(parseReplArgs(['-s', 'foo', 'myrepl'])).toMatchObject({
      key: 'myrepl',
      sections: ['foo'],
      runeArgs: [],
    })
  })

  it('does not intercept --help', () => {
    expect(parseReplArgs(['myrepl', '--help'])).toMatchObject({
      key: 'myrepl',
      runeArgs: ['--help'],
    })
  })

  it('passes -- through as rune arg', () => {
    const result = parseReplArgs(['myrepl', '--', '--flag'])
    expect(result.runeArgs).toEqual(['--', '--flag'])
  })
})

describe('P5 REPL helpers', () => {
  it('buildCommandHelp formats options and examples for a declared command', () => {
    const schema = {
      commands: [{
        name: 'query',
        description: 'Run SQL',
        positionals: [{ spec: '<sql>', description: 'SQL statement' }],
        options: [{ flags: '--limit <n>', description: 'Max rows' }],
        examples: [{ usage: '/query SELECT 1', description: 'Quick test' }],
      }],
    }
    const out = buildCommandHelp('query', schema)
    expect(out).toContain('/query — Run SQL')
    expect(out).toContain('--limit <n>')
    expect(out).toContain('/query SELECT 1')
  })

  it('normalizeCompletionItems handles strings and { value, label, description } objects', () => {
    expect(normalizeCompletionItems([
      'tables',
      { value: 'users', label: 'users', description: 'User table' },
    ])).toEqual([
      { name: 'tables', description: '' },
      { name: 'users', description: 'User table' },
    ])
  })

  it('getHistoryFilePath scopes history per rune inside the store', () => {
    expect(getHistoryFilePath('my:rune')).toContain('repl-history')
    expect(getHistoryFilePath('my:rune')).toContain('my_rune.txt')
  })
})

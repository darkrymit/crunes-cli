import { afterEach, describe, expect, it } from 'vitest'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// The REPL screen in a process of its own, typed into through a pipe: it reads keys the same way from
// a terminal. Every input that reaches the rune is reported on standard error.
const screen = pathToFileURL(join(process.cwd(), 'src', 'rune', 'commands', 'repl-tui.js')).href
const script = completes => `
  const { runTuiRepl } = await import(${JSON.stringify(screen)})
  process.on('unhandledRejection', err => { console.error('CRASH ' + err.message); process.exit(9) })
  let screen
  const stuck = process.env.STUCK_AT_EOF === '1'
  await runTuiRepl({
    key: 'probe', configRoot: '.', projectRoot: '.', sectionFilter: null,
    buildHelpText: () => 'THE HELP TEXT', setScreen(s) { screen = s },
    session: {
      banner: 'READY',
      initialPrompt: process.env.PROMPT,
      commandsSchema: { commands: [{ name: 'tables', description: 'List every table', options: [], positionals: [], examples: [], commands: [] }] },
      complete: ${completes ? "async tokens => ['SELECT', 'FROM'].filter(k => k.startsWith(tokens.at(-1).toUpperCase()))" : 'null'},
      step: async (event, { signal } = {}) => {
        if (event.type === 'eof') {
          console.error('EOF;')
          if (stuck) await new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new Error('gave up'))))
          return
        }
        if (event.text === 'log') screen.log('LOGGED BY THE RUNE')
        console.error('GOT ' + (event.text ?? '/' + event.args.$command) + ';')
        if (event.text === 'BEGIN') return { type: 'prompt', value: 'tx> ' }
      },
      dispose: async () => console.error('CLOSED'),
    },
  })
  process.exit(0)`

let store, child
afterEach(() => {
  child?.kill()
  rmSync(store, { recursive: true, force: true })
})

async function open(completes, env = {}) {
  store = mkdtempSync(join(tmpdir(), 'crunes-tui-'))
  child = spawn(process.execPath, ['--input-type=module', '-e', script(completes)], { env: { ...process.env, CRUNES_STORE: store, ...env } })
  let seen = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { seen += chunk })
  const ended = new Promise(resolve => child.on('close', resolve))
  const shows = text => expect.poll(() => seen, { timeout: 10_000, interval: 20 }).toContain(text)
  await shows('READY')
  return { type: keys => child.stdin.write(keys), shows, ended, seen: () => seen }
}

describe.each([['with its own completion', true], ['without its own completion', false]])('REPL screen, rune %s', (_name, completes) => {
  it('lists the commands after a slash, and runs one', async () => {
    const { type, shows, ended } = await open(completes)
    type('/')
    await shows('List every table')
    type('tables')
    // Tab takes the highlighted entry, so the list has to have narrowed down first.
    await shows('→ tables')
    type('\t')
    type('\r')
    await shows('GOT /tables;')
    type('\x03')
    expect(await ended).toBe(0)
  })

  it('sends a line, and closes on Ctrl+C', async () => {
    const { type, shows, ended } = await open(completes)
    type('hello')
    type('\r')
    await shows('GOT hello;')
    type('\x03')
    await shows('CLOSED')
    expect(await ended).toBe(0)
  })
})

it.each([['Ctrl+C', '\x03'], ['Ctrl+D', '\x04'], ['/exit', '/exit\r']])('tells the rune once that the input ended on %s', async (_name, keys) => {
  const { type, shows, ended, seen } = await open(false)
  type(keys)
  await shows('CLOSED')
  expect(await ended).toBe(0)
  expect(seen().match(/EOF;/g)).toHaveLength(1)
})

it("shows the rune's own prompt above the input and before what was sent, and lets the rune change it", async () => {
  const { type, shows, ended } = await open(false, { PROMPT: 'sqlite> ' })
  await shows('sqlite>')
  type('BEGIN')
  type('\r')
  await shows('sqlite> BEGIN')
  await shows('tx>')
  type('COMMIT')
  type('\r')
  await shows('tx> COMMIT')
  type('\x03')
  expect(await ended).toBe(0)
})

it('closes on a second Ctrl+C when the rune does not finish', async () => {
  const { type, shows, ended } = await open(false, { STUCK_AT_EOF: '1' })
  type('\x04')
  await shows('EOF;')
  type('\x03')
  await shows('CLOSED')
  expect(await ended).toBe(0)
}, 15_000)

it('shows what the rune logs', async () => {
  const { type, shows } = await open(false)
  type('log')
  type('\r')
  await shows('LOGGED BY THE RUNE')
})

it("Tab completes a word the rune offers, whatever its case", async () => {
  const { type, shows } = await open(true)
  type('sel')
  type('\t')
  await shows('SELECT')
  type('\r')
  await shows('GOT SELECT;')
})

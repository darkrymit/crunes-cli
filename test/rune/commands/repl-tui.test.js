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
  await runTuiRepl({
    key: 'probe', configRoot: '.', isVerbose: false, sectionFilter: null,
    buildHelpText: () => 'THE HELP TEXT', setSectionWriter() {},
    session: {
      banner: 'READY',
      commandsSchema: { commands: [{ name: 'tables', description: 'List every table', options: [], positionals: [], examples: [], commands: [] }] },
      complete: ${completes ? "async tokens => ['SELECT', 'FROM'].filter(k => k.startsWith(tokens.at(-1).toUpperCase()))" : 'null'},
      step: async event => console.error('GOT ' + (event.text ?? '/' + event.args.$command) + ';'),
      dispose: async () => console.error('CLOSED'),
    },
  })
  process.exit(0)`

let store, child
afterEach(() => {
  child?.kill()
  rmSync(store, { recursive: true, force: true })
})

async function open(completes) {
  store = mkdtempSync(join(tmpdir(), 'crunes-tui-'))
  child = spawn(process.execPath, ['--input-type=module', '-e', script(completes)], { env: { ...process.env, CRUNES_STORE: store } })
  let seen = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { seen += chunk })
  const ended = new Promise(resolve => child.on('close', resolve))
  const shows = text => expect.poll(() => seen, { timeout: 10_000, interval: 20 }).toContain(text)
  await shows('READY')
  return { type: keys => child.stdin.write(keys), shows, ended }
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

it("Tab completes a word the rune offers, whatever its case", async () => {
  const { type, shows } = await open(true)
  type('sel')
  type('\t')
  await shows('SELECT')
  type('\r')
  await shows('GOT SELECT;')
})

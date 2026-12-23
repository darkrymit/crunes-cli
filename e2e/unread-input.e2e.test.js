import { afterEach, describe, expect, it } from 'vitest'
import { makeProject, runeEntry, runePath } from './helpers.js'

let project
afterEach(() => project?.cleanup())

const MANY = `'x'.repeat(5_000_000)`

/** What the rune `r` returns; `leaves.mjs` stops reading at once, and `deaf` is a rune that never reads. */
function run(body) {
  project = makeProject({
    '.crunes/config.json': { runes: { r: runeEntry('r', ['shell.run:*', 'rune.run:*', 'rune.repl:*']), deaf: { ...runeEntry('deaf'), repl: runePath('deaf') } } },
    [runePath('r')]: `import { rune, shell } from '@utils'\nexport async function run() { ${body} }`,
    [runePath('deaf')]: `export async function run() { return 'never read it' }
export async function inputRepl() { return { type: 'done' } }`,
    'leaves.mjs': 'process.stdin.destroy(); setTimeout(() => process.exit(3), 500)',
  })
  const result = project.run(['run', 'r'])
  expect(result.code, result.report).toBe(0)
  return result.stdout.trim()
}

const writeUntilExit = write => `
  const exit = new Promise(resolve => s.on('exit', resolve))
  s.open()
  let ended = false
  exit.then(() => { ended = true })
  for (let i = 0; i < 100 && !ended; i++) { ${write}; await new Promise(r => setTimeout(r, 30)) }
  ${write}
  return 'exit ' + await exit`

describe('input a program does not read to its end', () => {
  it('leaves shell.exec with the exit status', () => {
    expect(run(`const r = await shell.exec('node leaves.mjs', { stdin: ${MANY}, throw: false }); return 'exit ' + r.exitCode`)).toBe('exit 3')
  })

  it('leaves shell.spawn with the exit status', () => {
    expect(run(`const s = shell.spawn('node leaves.mjs'); ${writeUntilExit(`s.stdin.write('x'.repeat(100_000))`)}`)).toBe('exit 3')
  })

  it('leaves rune.exec with the result', () => {
    expect(run(`const r = await rune.exec('deaf', [], { stdin: ${MANY} }); return r.sections[0].data.content`)).toBe('never read it')
  })

  it('leaves a REPL session with its end', () => {
    expect(run(`const s = rune.spawn('deaf', [], { repl: true }); ${writeUntilExit(`s.write('hello')`)}`)).toBe('exit 0')
  })
})
